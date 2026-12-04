"""The tutor's people: you, your colleagues, anyone, each with a name, a face and a voice.

A face is one of the built-in avatars, or a GLB you upload (a 3D person with a humanoid rig and the ARKit and Oculus
mouth shapes TalkingHead animates, as Avaturn and similar tools export). A voice is one of Azure's neural voices, or
the person's own voice through Azure personal voice, made from two recordings: the person reading Microsoft's consent
statement, and a short sample. Azure checks the consent recording matches the sample's speaker, so nobody's voice can
be copied without them saying, in that voice, that they agree.

People are kept in generated/tutor-people/people.json, their avatars and samples beside it. The cloning steps run at
Azure: start() sends the consent, refresh() moves on to the voice once Azure has accepted the consent, and records the
speaker profile id once the voice is ready.
"""
from __future__ import annotations

import json
import re
import secrets
import struct
import threading
from pathlib import Path
from typing import Any

from ..core.errors import ApiError
from ..core.files import write_atomic
from ..gateways.personal_voice import PersonalVoices, PersonalVoiceUnavailable

BUILT_IN_AVATARS = {"sonia": "F", "ava": "F", "ryan": "M"}
MAX_PEOPLE = 30
MAX_AVATAR_BYTES = 60 * 2**20
MAX_WAV_BYTES = 30 * 2**20
# A face's JSON part (names, nodes, materials) is a few hundred kilobytes; one far bigger is refused before it is parsed.
MAX_GLB_JSON_BYTES = 8 * 2**20
BASE_MODEL = "PhoenixLatestNeural"  # the personal voice model that also sends word timings and mouth shapes
LOCALES = ["en-GB", "en-US"]

# The bones TalkingHead poses (its posePropNames, which a test reads from the installed package). It refuses a model
# missing any of them ("Avatar object Hips not found"), so an upload is checked for them first. Names are read as
# three.js reads them (no ":", "." or "/", spaces as "_"), and Mixamo's "mixamorig" prefix is dropped, as TalkingHead
# drops it, so "mixamorig:Hips" counts as Hips.
RIG = (["Hips", "Spine", "Spine1", "Spine2", "Neck", "Head"]
       + [side + bone for side in ("Left", "Right")
          for bone in ("Shoulder", "Arm", "ForeArm", "Hand", "UpLeg", "Leg", "Foot", "ToeBase")]
       + [f"{side}Hand{finger}{n}" for side in ("Left", "Right")
          for finger in ("Thumb", "Index", "Middle", "Ring", "Pinky") for n in (1, 2, 3)])
# The Oculus mouth shapes the lip-sync moves between. viseme_sil, the mouth at rest, is not needed: Sonia has none.
# TalkingHead gathers the shapes from every mesh into one set, so they may be spread across meshes.
VISEMES = ["viseme_PP", "viseme_FF", "viseme_TH", "viseme_DD", "viseme_kk", "viseme_CH", "viseme_SS", "viseme_nn",
           "viseme_RR", "viseme_aa", "viseme_E", "viseme_I", "viseme_O", "viseme_U"]
# Avatar SDK MetaPerson names the same Oculus visemes without the prefix, and I, O and U as ih, oh and ou. An upload
# with those names is renamed (prepare_avatar), so a MetaPerson export works as it comes.
BARE_VISEMES = {"sil": "viseme_sil", "PP": "viseme_PP", "FF": "viseme_FF", "TH": "viseme_TH", "DD": "viseme_DD",
                "kk": "viseme_kk", "CH": "viseme_CH", "SS": "viseme_SS", "nn": "viseme_nn", "RR": "viseme_RR",
                "aa": "viseme_aa", "E": "viseme_E", "ih": "viseme_I", "oh": "viseme_O", "ou": "viseme_U"}
MAKE_ONE = ("A 3D scan, or a mesh made from a photo, has neither. Make one from a selfie with Avaturn or Avatar SDK "
            "MetaPerson, and export it as GLB with ARKit blendshapes and visemes.")


def _named(names: list[str], limit: int = 4) -> str:
    """A few names from a list, and how many more there are."""
    shown = ", ".join(names[:limit])
    return shown + (f" and {len(names) - limit} more" if len(names) > limit else "")


def _bone(name: Any) -> str:
    """A node's name as TalkingHead looks it up: sanitised as three.js does, without Mixamo's prefix."""
    return re.sub(r"[\[\].:/]", "", re.sub(r"\s", "_", str(name))).replace("mixamorig", "")


_DAMAGED = "This .glb file is damaged or incomplete. Export it again, and upload the whole file."
# What json.loads and the walk over its result can raise for a file that is not what it claims: deep nesting raises
# RecursionError, which is not a ValueError.
_UNREADABLE = (struct.error, ValueError, TypeError, AttributeError, KeyError, IndexError, RecursionError, OverflowError)


def _read_glb(raw: bytes) -> tuple[dict[str, Any], int] | str:
    """The file's JSON part and its length in bytes, or why it cannot be read. Only the JSON is parsed, so a large model
    costs little to check."""
    if raw[:4] != b"glTF":
        return "Upload a binary glTF (.glb) file."
    try:
        _, version, _ = struct.unpack_from("<4sII", raw, 0)
        length, kind = struct.unpack_from("<I4s", raw, 12)
        if version == 1:
            return "This is a glTF 1 file; export it as glTF 2 (.glb)."
        if version != 2 or kind != b"JSON" or 20 + length > len(raw):
            return _DAMAGED
        if length > MAX_GLB_JSON_BYTES:
            return "This .glb file's description part is too large for a face. Export it again from Avaturn or MetaPerson."
        doc = json.loads(raw[20:20 + length])
    except _UNREADABLE:
        return _DAMAGED
    return (doc, length) if isinstance(doc, dict) else _DAMAGED


def _shape_lists(doc: dict[str, Any]) -> list[list[Any]]:
    """Each mesh's list of shape names. three.js names a mesh's shapes from its extras.targetNames; without them the
    shapes have only numbers, which the lip-sync cannot find."""
    out = []
    for mesh in doc.get("meshes", []):
        names = (mesh.get("extras") or {}).get("targetNames")
        if isinstance(names, list):
            out.append(names)
    return out


def _rename_visemes(doc: dict[str, Any]) -> bool:
    """Renames MetaPerson's bare viseme names in place, and says whether it did. The choice is made once for the whole
    file: if no mesh uses viseme_ names and one has the bare set (aa and PP at least), every bare name in every mesh is
    renamed, the teeth's as well as the head's. A file named the Oculus way is left alone."""
    lists = _shape_lists(doc)
    names = {str(n) for names in lists for n in names}
    if any(n.startswith("viseme_") for n in names) or not {"aa", "PP"} <= names:
        return False
    for names in lists:
        names[:] = [BARE_VISEMES.get(n, n) if isinstance(n, str) else n for n in names]
    return True


def _problem(doc: dict[str, Any]) -> str | None:
    """Why TalkingHead could not animate the model this JSON describes, or None if it can."""
    nodes = doc.get("nodes", [])
    # Only a skin's joints are bones: a named node in no skin moves nothing, so it does not count towards the rig.
    joints = {j for skin in doc.get("skins", []) for j in skin.get("joints", [])}
    bones = {_bone(nodes[j].get("name", "")) for j in joints if isinstance(j, int) and 0 <= j < len(nodes)}
    shapes = {str(n) for names in _shape_lists(doc) for n in names}
    missing_bones = [b for b in RIG if b not in bones]
    missing_shapes = [v for v in VISEMES if v not in shapes]
    problems = []
    if len(missing_bones) == len(RIG):
        problems.append("it has no humanoid skeleton (Hips, Spine, Head, arms, hands and legs)")
    elif missing_bones:
        problems.append(f"its skeleton lacks {_named(missing_bones)}")
    if len(missing_shapes) == len(VISEMES):
        problems.append(f"it has none of the mouth shapes the lips move between ({_named(VISEMES, 3)})")
    elif missing_shapes:
        problems.append(f"it lacks the mouth shapes {_named(missing_shapes)}")
    if not problems:
        return None
    return f"This model cannot talk: {' and '.join(problems)}. {MAKE_ONE}"


def prepare_avatar(raw: bytes) -> tuple[bytes, str | None]:
    """The file to keep, with MetaPerson's bare viseme names renamed, and why TalkingHead could not animate it (None if
    it can). The JSON is read once for both."""
    read = _read_glb(raw)
    if isinstance(read, str):
        return raw, read
    doc, length = read
    try:
        renamed = _rename_visemes(doc)
        problem = _problem(doc)
    except _UNREADABLE:
        return raw, _DAMAGED
    if renamed:
        chunk = json.dumps(doc, separators=(",", ":")).encode()
        chunk += b" " * (-len(chunk) % 4)  # a GLB chunk is padded to four bytes, with spaces for JSON
        rest = raw[20 + length:]  # the binary chunk, untouched
        raw = (b"glTF" + struct.pack("<II", 2, 20 + len(chunk) + len(rest)) + struct.pack("<I", len(chunk))
               + b"JSON" + chunk + rest)
    return raw, problem


def face_of(doc: dict[str, Any]) -> dict[str, str]:
    """Which tool made a face, and the name of its root node. Each tool's skeleton stands a little differently, so the
    tutor applies the same corrections to an uploaded face as to the built-in face from that tool: without Ryan's, an
    Avatar SDK face bows its head. TalkingHead looks for a root called Armature, which MetaPerson calls AvatarRoot."""
    nodes = doc.get("nodes", [])
    names = {str(n.get("name", "")) for n in nodes}
    generator = str(doc.get("asset", {}).get("generator") or "")
    if {"AvatarBody", "AvatarTeethLower"} & names:
        maker = "avatarsdk"
    elif generator.startswith("Avaturn") or any(n.startswith("avaturn_") for n in names):
        maker = "avaturn"
    else:
        maker = "other"
    roots = (doc.get("scenes") or [{}])[0].get("nodes") or []
    first = roots[0] if roots else None
    root = str(nodes[first].get("name", "")) if isinstance(first, int) and 0 <= first < len(nodes) else ""
    return {"maker": maker, "root": root}


def avatar_problem(raw: bytes) -> str | None:
    """Why TalkingHead could not animate this GLB as it stands, or None if it can: it needs the humanoid rig it poses
    and the mouth shapes the lip-sync moves."""
    read = _read_glb(raw)
    if isinstance(read, str):
        return read
    try:
        return _problem(read[0])
    except _UNREADABLE:
        return _DAMAGED


# A choice of Azure's neural voices; any of them works with the avatars' lip-sync.
STANDARD_VOICES = {
    "en-GB-SoniaNeural": "Sonia (British, female)", "en-GB-RyanNeural": "Ryan (British, male)",
    "en-GB-LibbyNeural": "Libby (British, female)", "en-GB-ThomasNeural": "Thomas (British, male)",
    "en-GB-MaisieNeural": "Maisie (British, girl)", "en-GB-OliverNeural": "Oliver (British, male)",
    "en-US-AvaNeural": "Ava (American, female)", "en-US-AndrewNeural": "Andrew (American, male)",
    "en-US-EmmaNeural": "Emma (American, female)", "en-US-BrianNeural": "Brian (American, male)",
    "en-AU-NatashaNeural": "Natasha (Australian, female)", "en-AU-WilliamNeural": "William (Australian, male)",
    "en-IN-NeerjaNeural": "Neerja (Indian English, female)", "en-IN-PrabhatNeural": "Prabhat (Indian English, male)",
    "en-IE-EmilyNeural": "Emily (Irish, female)", "en-IE-ConnorNeural": "Connor (Irish, male)",
    "en-ZA-LeahNeural": "Leah (South African, female)", "en-NG-AbeoNeural": "Abeo (Nigerian English, male)",
}

CONSENT = ("I {name} am aware that recordings of my voice will be used by {company} to create and use a synthetic "
           "version of my voice.")
SAMPLE_TEXT = ("Good morning. I'm recording this so the tutor can speak in my own voice. I'll read a few ordinary "
               "sentences at my normal speed. The weather has been changeable this week, so I've carried an umbrella "
               "everywhere. On Saturdays I like to walk by the river, then have a coffee and read for an hour. Numbers "
               "are tricky to say clearly: three hundred and forty-two, nineteen eighty-seven, and seven point five. "
               "Thank you for listening; that should be plenty to work with.")


def wav_seconds(raw: bytes) -> float:
    """The length of a PCM WAV file, from its header. Raises ValueError for anything else."""
    if len(raw) < 44 or raw[:4] != b"RIFF" or raw[8:12] != b"WAVE":
        raise ValueError("not a WAV file")
    pos, rate, channels, bits, data = 12, 0, 0, 0, 0
    while pos + 8 <= len(raw):
        chunk, size = raw[pos:pos + 4], struct.unpack("<I", raw[pos + 4:pos + 8])[0]
        if chunk == b"fmt ":
            _, channels, rate, _, _, bits = struct.unpack("<HHIIHH", raw[pos + 8:pos + 24])
        elif chunk == b"data":
            data = min(size, len(raw) - pos - 8)
            break
        pos += 8 + size + (size & 1)
    if not (rate and channels and bits and data):
        raise ValueError("WAV header without format or data")
    return data / (rate * channels * bits / 8)


class TutorPeopleService:
    def __init__(self, folder: Path, voices: PersonalVoices):
        self.folder, self.voices = folder, voices
        self.avatars = folder / "avatars"
        self.samples = folder / "samples"
        self._lock = threading.Lock()
        self._faces: dict[str, tuple[int, dict[str, str]]] = {}  # each uploaded file's time and face_of
        self._faces_lock = threading.Lock()  # its own: _public runs both inside and outside self._lock

    # ----- the store -----

    def _load(self) -> list[dict[str, Any]]:
        try:
            return json.loads((self.folder / "people.json").read_text())
        except (OSError, ValueError):
            return []

    def _save(self, people: list[dict[str, Any]]) -> None:
        self.folder.mkdir(parents=True, exist_ok=True)
        path = self.folder / "people.json"
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(people, indent=2))
        tmp.replace(path)

    def _find(self, people: list[dict[str, Any]], person_id: str) -> dict[str, Any]:
        for p in people:
            if p["id"] == person_id:
                return p
        raise ApiError(404, "not_found", "No such person.")

    def _public(self, p: dict[str, Any]) -> dict[str, Any]:
        out = {k: p[k] for k in ("id", "name", "body", "avatar", "voice", "locale")}
        glb = self.avatars / f"{p['id']}.glb"
        try:  # one look at the file: it can be deleted while the list is being made
            stat = glb.stat() if p["avatar"] == "custom" else None
        except OSError:
            stat = None
        # The file's time in the URL, so a new upload is not served from the browser's cache.
        out["avatar_url"] = f"/api/tutor/people/{p['id']}/avatar.glb?v={int(stat.st_mtime)}" if stat else None
        out["face"] = self._face(glb, stat.st_mtime_ns) if stat else None
        pv = p.get("personal")
        out["personal"] = ({"status": pv["status"], "error": pv.get("error"), "speaker_profile_id": pv.get("speaker_profile_id"),
                            "base_model": BASE_MODEL} if pv else None)
        return out

    def _face(self, glb: Path, mtime_ns: int) -> dict[str, str]:
        """face_of for an uploaded file, read from its JSON part only, and kept until the file changes (one entry per
        file). Worked out from the file, not stored, so faces uploaded before this existed get it too."""
        with self._faces_lock:
            kept = self._faces.get(glb.name)
        if kept and kept[0] == mtime_ns:
            return kept[1]
        face = {"maker": "other", "root": ""}
        try:
            with glb.open("rb") as f:
                head = f.read(20)
                length = struct.unpack_from("<I", head, 12)[0] if len(head) == 20 else 0
                read = _read_glb(head + f.read(min(length, MAX_GLB_JSON_BYTES + 1)))
            if isinstance(read, tuple):
                face = face_of(read[0])
        except (OSError, *_UNREADABLE):
            pass  # gone or damaged: shown with no corrections, as before this existed
        with self._faces_lock:
            if glb.exists():  # not for a person deleted while this was read
                self._faces[glb.name] = (mtime_ns, face)
        return face

    def list(self) -> dict[str, Any]:
        return {"people": [self._public(p) for p in self._load()], "standard_voices": STANDARD_VOICES,
                "built_in_avatars": BUILT_IN_AVATARS, "locales": LOCALES, "consent": CONSENT, "sample_text": SAMPLE_TEXT,
                "personal_voice": self.voices.status(), "base_model": BASE_MODEL}

    def _check(self, name: str, body: str, avatar: str, voice: str, locale: str) -> None:
        if not name.strip():
            raise ApiError(400, "invalid_request", "Give the person a name.")
        if body not in ("F", "M"):
            raise ApiError(400, "invalid_request", "Body must be F or M (it sets the avatar's idle poses).")
        if avatar not in {*BUILT_IN_AVATARS, "custom"}:
            raise ApiError(400, "invalid_request", "Choose a built-in face or upload one.")
        if voice not in STANDARD_VOICES:
            raise ApiError(400, "invalid_request", "Choose one of the listed voices.")
        if locale not in LOCALES:
            raise ApiError(400, "invalid_request", f"Locale must be one of: {', '.join(LOCALES)}.")

    def create(self, name: str, body: str, avatar: str, voice: str, locale: str) -> dict[str, Any]:
        self._check(name, body, avatar, voice, locale)
        with self._lock:
            people = self._load()
            if len(people) >= MAX_PEOPLE:
                raise ApiError(409, "too_many", f"There are already {MAX_PEOPLE} people; delete one first.")
            person = {"id": secrets.token_hex(5), "name": name.strip()[:40], "body": body,
                      "avatar": "sonia" if avatar == "custom" else avatar,  # custom once a file is uploaded
                      "voice": voice, "locale": locale, "personal": None}
            people.append(person)
            self._save(people)
        return self._public(person)

    def update(self, person_id: str, changes: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            people = self._load()
            p = self._find(people, person_id)
            merged = {**p, **{k: v for k, v in changes.items() if v is not None}}
            if merged["avatar"] == "custom" and not (self.avatars / f"{person_id}.glb").exists():
                raise ApiError(400, "invalid_request", "Upload a GLB first.")
            self._check(merged["name"], merged["body"], merged["avatar"], merged["voice"], merged["locale"])
            p.update({k: merged[k] for k in ("name", "body", "avatar", "voice", "locale")})
            p["name"] = p["name"].strip()[:40]
            self._save(people)
        return self._public(p)

    def delete(self, person_id: str) -> dict[str, Any]:
        """Deletes the person here, their files, and their personal voice and consent at Azure."""
        with self._lock:
            people = self._load()
            p = self._find(people, person_id)
            pv = p.get("personal") or {}
            if pv.get("consent_id") or pv.get("voice_id"):
                try:
                    self.voices.delete(pv.get("voice_id"), pv.get("consent_id"))
                except PersonalVoiceUnavailable as exc:
                    raise ApiError(502, "azure_refused", f"Azure would not delete the voice, so nothing was deleted: {exc}") from exc
            for f in (self.avatars / f"{person_id}.glb", self.samples / f"{person_id}.wav"):
                f.unlink(missing_ok=True)
            with self._faces_lock:
                self._faces.pop(f"{person_id}.glb", None)
            self._save([q for q in people if q["id"] != person_id])
        return {"deleted": person_id}

    # ----- the face -----

    def upload_avatar(self, person_id: str, raw: bytes) -> dict[str, Any]:
        if len(raw) > MAX_AVATAR_BYTES:
            raise ApiError(400, "invalid_request", f"The model is over {MAX_AVATAR_BYTES // 2**20} MB.")
        with self._lock:
            self._find(self._load(), person_id)  # an unknown person is a 404 before any work on the file
        raw, problem = prepare_avatar(raw)
        if problem:  # refused here, rather than failing in the browser with "Hips not found"
            raise ApiError(400, "invalid_request", problem)
        with self._lock:
            people = self._load()
            p = self._find(people, person_id)
            # the browser may be loading the old face while it is replaced, so it must never see half a file
            write_atomic(self.avatars / f"{person_id}.glb", raw, mode=0o644)  # readable as a plain upload was
            p["avatar"] = "custom"
            self._save(people)
        return self._public(p)

    def avatar_file(self, person_id: str) -> Path:
        path = self.avatars / f"{person_id}.glb"
        if not path.exists():
            raise ApiError(404, "not_found", "No uploaded avatar for this person.")
        return path

    # ----- the voice -----

    def consent_text(self, name: str, company: str) -> str:
        return CONSENT.format(name=name.strip(), company=company.strip())

    def start_voice(self, person_id: str, company: str, consent_wav: bytes, sample_wav: bytes) -> dict[str, Any]:
        """Sends the consent recording to Azure and keeps the sample until Azure has accepted it."""
        if not company.strip():
            raise ApiError(400, "invalid_request", "Name the company or organisation: the consent statement says it.")
        for label, raw, low, high in (("consent", consent_wav, 3, 40), ("sample", sample_wav, 5, 90)):
            if len(raw) > MAX_WAV_BYTES:
                raise ApiError(400, "invalid_request", f"The {label} recording is over 30 MB.")
            try:
                seconds = wav_seconds(raw)
            except ValueError:
                raise ApiError(400, "invalid_request", f"The {label} recording must be a WAV file.") from None
            if not low <= seconds <= high:
                raise ApiError(400, "invalid_request", f"The {label} recording is {seconds:.0f} s; it must be {low} to {high} s.")
        status = self.voices.status()
        if not status.get("ready"):
            raise ApiError(409, "personal_voice_unavailable", status.get("detail") or "Personal voice is not available.")
        with self._lock:
            people = self._load()
            p = self._find(people, person_id)
            if p.get("personal") and p["personal"]["status"] in ("consent", "voice"):
                raise ApiError(409, "busy", "Azure is still working on this person's voice.")
            stamp = secrets.token_hex(3)
            consent_id, voice_id = f"tutor-{person_id}-consent-{stamp}", f"tutor-{person_id}-voice-{stamp}"
            try:
                self.voices.create_consent(consent_id, p["name"], company.strip(), p["locale"], consent_wav)
            except PersonalVoiceUnavailable as exc:
                raise ApiError(502, "azure_refused", str(exc)) from exc
            self.samples.mkdir(parents=True, exist_ok=True)
            (self.samples / f"{person_id}.wav").write_bytes(sample_wav)
            p["personal"] = {"status": "consent", "consent_id": consent_id, "voice_id": voice_id, "company": company.strip()}
            self._save(people)
        return self._public(p)

    def refresh_voice(self, person_id: str) -> dict[str, Any]:
        """Moves the cloning on: consent accepted → send the sample; voice ready → keep its speaker profile id."""
        with self._lock:
            people = self._load()
            p = self._find(people, person_id)
            pv = p.get("personal")
            if not pv or pv["status"] not in ("consent", "voice"):
                return self._public(p)
            try:
                if pv["status"] == "consent":
                    state = self.voices.consent(pv["consent_id"])
                    if state.get("status") == "Succeeded":
                        sample = self.samples / f"{person_id}.wav"
                        made = self.voices.create_voice(pv["voice_id"], pv["consent_id"], sample.read_bytes())
                        pv.update(status="voice", speaker_profile_id=made.get("speakerProfileId"))
                    elif state.get("status") == "Failed":
                        pv.update(status="failed", error=f"Azure rejected the consent recording. {state.get('statusMessage', '')}".strip())
                else:
                    state = self.voices.voice(pv["voice_id"])
                    if state.get("status") == "Succeeded":
                        pv.update(status="ready", speaker_profile_id=state.get("speakerProfileId") or pv.get("speaker_profile_id"))
                        (self.samples / f"{person_id}.wav").unlink(missing_ok=True)
                    elif state.get("status") == "Failed":
                        pv.update(status="failed", error=f"Azure could not make the voice. {state.get('statusMessage', '')}".strip())
            except (PersonalVoiceUnavailable, OSError) as exc:
                pv.update(status="failed", error=str(exc))
            self._save(people)
        return self._public(p)

    def remove_voice(self, person_id: str) -> dict[str, Any]:
        """Deletes the person's cloned voice and consent at Azure; they go back to their chosen standard voice."""
        with self._lock:
            people = self._load()
            p = self._find(people, person_id)
            pv = p.get("personal") or {}
            try:
                self.voices.delete(pv.get("voice_id"), pv.get("consent_id"))
            except PersonalVoiceUnavailable as exc:
                raise ApiError(502, "azure_refused", str(exc)) from exc
            (self.samples / f"{person_id}.wav").unlink(missing_ok=True)
            p["personal"] = None
            self._save(people)
        return self._public(p)

    def token(self) -> dict[str, Any]:
        try:
            return {"token": self.voices.token(), "region": self.voices.region}
        except PersonalVoiceUnavailable as exc:
            raise ApiError(503, "personal_voice_unavailable", str(exc)) from exc
