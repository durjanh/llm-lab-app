"""The tutor's people: create, upload a face, and clone a voice through a fake Azure personal voice, so no Azure and
no cost."""
from __future__ import annotations

import json
import os
import re
import struct
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from backend.app.api import deps
from backend.app.gateways.personal_voice import PersonalVoiceUnavailable, explain
from backend.app.main import create_app
from backend.app.services import tutor_people as P
from backend.app.services.tutor_people import (RIG, VISEMES, TutorPeopleService, avatar_problem, face_of, wav_seconds,
                                               prepare_avatar)
from backend.app.settings import Settings
from backend.tests.test_aftercare import ScriptedClient
from backend.tests.test_api import LAB


def wav(seconds: float, rate: int = 24000) -> bytes:
    data = b"\x00\x00" * int(seconds * rate)
    fmt = struct.pack("<HHIIHH", 1, 1, rate, rate * 2, 2, 16)
    return (b"RIFF" + struct.pack("<I", 36 + len(data)) + b"WAVE" + b"fmt " + struct.pack("<I", 16) + fmt
            + b"data" + struct.pack("<I", len(data)) + data)


class FakeVoices:
    configured, region = True, "swedencentral"

    def __init__(self, ready: bool = True) -> None:
        self.ready = ready
        self.calls: list[tuple[str, Any]] = []
        self.consent_state = "Running"
        self.voice_state = "Running"

    def status(self) -> dict[str, Any]:
        return {"configured": True, "ready": self.ready, "detail": "Ready." if self.ready else "Azure refused: limited access."}

    def token(self) -> str:
        return "aad#res#tok"

    def create_consent(self, consent_id: str, talent: str, company: str, locale: str, wav: bytes) -> dict[str, Any]:
        self.calls.append(("consent", (consent_id, talent, company, locale, len(wav))))
        return {"status": "NotStarted"}

    def create_voice(self, voice_id: str, consent_id: str, wav: bytes) -> dict[str, Any]:
        self.calls.append(("voice", (voice_id, consent_id, len(wav))))
        return {"status": "NotStarted", "speakerProfileId": "profile-123"}

    def consent(self, consent_id: str) -> dict[str, Any]:
        return {"status": self.consent_state}

    def voice(self, voice_id: str) -> dict[str, Any]:
        return {"status": self.voice_state, "speakerProfileId": "profile-123"}

    def delete(self, voice_id: str | None, consent_id: str | None) -> None:
        self.calls.append(("delete", (voice_id, consent_id)))


def make(tmp_path: Path, voices: FakeVoices) -> tuple[TestClient, TutorPeopleService]:
    settings = Settings(port=8000, budget_usd=1.0, generated_dir=tmp_path, frontend_dist=tmp_path / "dist",
                        models_dir=tmp_path / "no-models")
    app = create_app(settings, client=ScriptedClient([]))
    service = TutorPeopleService(tmp_path / "tutor-people", voices)
    app.dependency_overrides[deps.tutor_people] = lambda: service
    return TestClient(app, base_url="http://localhost:8000"), service


def glb(bones: list[str] | None = None, shapes: list[str] | None = None, prefix: str = "", skinned: bool = True,
        more_shapes: list[list[str]] = (), **extra: Any) -> bytes:
    """A binary glTF with these bones (every one TalkingHead poses, by default), joints of one skin, and mouth shapes
    (every viseme) on a head mesh, plus any more meshes' shapes."""
    nodes = [{"name": prefix + b} for b in (RIG if bones is None else bones)]
    meshes = [{"name": "Head", "extras": {"targetNames": VISEMES if shapes is None else shapes}}]
    meshes += [{"extras": {"targetNames": names}} for names in more_shapes]
    doc = {"asset": {"version": "2.0"}, "nodes": nodes, "meshes": meshes, **extra}
    if skinned and "skins" not in extra:
        doc["skins"] = [{"joints": list(range(len(nodes)))}]
    body = json.dumps(doc).encode()
    body += b" " * (-len(body) % 4)
    return b"glTF" + struct.pack("<II", 2, 20 + len(body)) + struct.pack("<I", len(body)) + b"JSON" + body


def test_a_face_that_talkinghead_cannot_animate_is_refused_with_what_it_lacks() -> None:
    # Found in use: a mesh made from a photo had no rig and no mouth shapes, uploaded fine, and then failed in the
    # browser with "Avatar object Hips not found".
    assert avatar_problem(glb()) is None
    assert avatar_problem(glb(prefix="mixamorig")) is None  # Mixamo's names, which TalkingHead strips
    assert avatar_problem(glb(prefix="mixamorig:")) is None  # found in review: as Mixamo writes them, with a colon
    assert avatar_problem(glb(shapes=VISEMES + ["viseme_sil", "jawOpen"])) is None
    scan = avatar_problem(glb(bones=["Face"], shapes=[]))
    assert scan.startswith("This model cannot talk: it has no humanoid skeleton") and "none of the mouth shapes" in scan
    assert "Avaturn" in scan
    partial = avatar_problem(glb(bones=[b for b in RIG if not b.startswith("LeftHand")], shapes=VISEMES[:-2]))
    assert "its skeleton lacks LeftHand, LeftHandThumb1, LeftHandThumb2, LeftHandThumb3 and 12 more" in partial
    assert "it lacks the mouth shapes viseme_O, viseme_U" in partial
    assert avatar_problem(b"not a model") == "Upload a binary glTF (.glb) file."
    assert "glTF 1 file" in avatar_problem(b"glTF" + struct.pack("<II", 1, 0) + glb()[12:])
    # found in review: a cut-short or damaged file was told it was the wrong type
    for broken in (b"glTF" + b"\0" * 100, glb()[:30], glb()[:10], glb().replace(b'"nodes": [', b'"nodes": 5, "x": [', 1),
                   glb(skins=[5]), glb(meshes=[1])):
        assert "damaged or incomplete" in avatar_problem(broken)
        assert "damaged or incomplete" in prepare_avatar(broken)[1]
    # found in review: deeply nested JSON raised RecursionError, which escaped as a 500; a list is not a glTF either
    for body in (b"[" * 100_000, b"[1, 2]  "):
        nested = b"glTF" + struct.pack("<II", 2, 20 + len(body)) + struct.pack("<I", len(body)) + b"JSON" + body
        assert "damaged or incomplete" in avatar_problem(nested)


def test_only_a_skins_joints_count_as_the_rig() -> None:
    # Found in review: empty nodes named like a rig, in no skin, passed the check and then moved nothing.
    assert "no humanoid skeleton" in avatar_problem(glb(skinned=False))
    odd = glb(skins=[{"joints": ["Hips", -1, 10_000]}])  # names and out-of-range indexes are not joints
    assert "no humanoid skeleton" in avatar_problem(odd)


def test_metapersons_bare_viseme_names_are_renamed_to_the_ones_talkinghead_looks_for(tmp_path: Path) -> None:
    # Found in use: a MetaPerson export with visemes was refused, because it names them aa, PP, ih… not viseme_aa.
    bare = ["jawOpen", "CH", "DD", "E", "FF", "PP", "RR", "SS", "TH", "aa", "ih", "kk", "nn", "oh", "ou", "sil"]
    raw = glb(shapes=bare) + b"BIN-CHUNK-BYTES!"  # a binary chunk after the JSON must come through untouched
    assert avatar_problem(raw) is not None
    fixed, problem = prepare_avatar(raw)
    assert problem is None and avatar_problem(fixed) is None and fixed.endswith(b"BIN-CHUNK-BYTES!")
    assert struct.unpack_from("<I", fixed, 8)[0] == len(fixed) and struct.unpack_from("<I", fixed, 12)[0] % 4 == 0
    names = json.loads(fixed[20:20 + struct.unpack_from("<I", fixed, 12)[0]])["meshes"][0]["extras"]["targetNames"]
    assert names[:4] == ["jawOpen", "viseme_CH", "viseme_DD", "viseme_E"] and "viseme_I" in names and "viseme_U" in names
    # found in review: the choice is made for the whole file, so the teeth's few bare names are renamed too
    teeth, problem = prepare_avatar(glb(shapes=bare, more_shapes=[["jawOpen", "aa", "oh", 7]]))
    doc = json.loads(teeth[20:20 + struct.unpack_from("<I", teeth, 12)[0]])
    assert problem is None and doc["meshes"][1]["extras"]["targetNames"] == ["jawOpen", "viseme_aa", "viseme_O", 7]
    # left alone: a model already named the Oculus way (even with a stray bare name), one without the bare set, and a
    # file that will not parse
    for same in (glb(), glb(more_shapes=[["aa", "PP"]]), glb(shapes=["E", "jawOpen"]), b"not a model", glb()[:30]):
        assert prepare_avatar(same)[0] is same
    # and the upload renames them before checking, so the export is accepted as it comes
    client, service = make(tmp_path, FakeVoices())
    me = client.post("/api/tutor/people", headers=LAB, json={"name": "Me", "body": "M", "avatar": "ryan",
                                                             "voice": "en-GB-ThomasNeural"}).json()
    up = client.post(f"/api/tutor/people/{me['id']}/avatar", headers=LAB,
                     files={"file": ("model.glb", raw, "model/gltf-binary")})
    assert up.status_code == 200 and b"viseme_aa" in service.avatar_file(me["id"]).read_bytes()
    # found in review: written through a temporary file, so the browser never reads half of it; none is left behind
    assert [f.name for f in service.avatar_file(me["id"]).parent.iterdir()] == [f"{me['id']}.glb"]
    # and an unknown person is a 404 before any work on the file
    gone = client.post("/api/tutor/people/0000000000/avatar", headers=LAB,
                       files={"file": ("model.glb", b"not a model", "model/gltf-binary")})
    assert gone.status_code == 404


def test_an_uploaded_face_says_which_tool_made_it_and_its_root(tmp_path: Path) -> None:
    # Found in use: an Avatar SDK face bowed its head, because the page could not tell it needed Ryan's corrections.
    sdk = glb(bones=["Hips"] + RIG[1:] + ["AvatarBody", "AvatarRoot"], scenes=[{"nodes": [len(RIG) + 1]}])
    assert face_of(json.loads(sdk[20:20 + struct.unpack_from("<I", sdk, 12)[0]])) == {"maker": "avatarsdk",
                                                                                    "root": "AvatarRoot"}
    assert face_of({"asset": {"generator": "Avaturn.me | Blender"}}) == {"maker": "avaturn", "root": ""}
    assert face_of({"nodes": [{"name": "avaturn_hair_0"}]})["maker"] == "avaturn"
    assert face_of({"nodes": [{"name": "Hips"}], "scenes": [{"nodes": [0]}]}) == {"maker": "other", "root": "Hips"}
    assert face_of({"nodes": [], "scenes": [{"nodes": [3]}]})["root"] == ""  # a root that is not there
    client, service = make(tmp_path, FakeVoices())
    me = client.post("/api/tutor/people", headers=LAB, json={"name": "Me", "body": "M", "avatar": "ryan",
                                                             "voice": "en-GB-ThomasNeural"}).json()
    assert me["face"] is None  # a built-in face
    client.post(f"/api/tutor/people/{me['id']}/avatar", headers=LAB, files={"file": ("m.glb", sdk, "model/gltf-binary")})
    listed = client.get("/api/tutor/people", headers=LAB).json()["people"][0]
    assert listed["face"] == {"maker": "avatarsdk", "root": "AvatarRoot"}
    # worked out from the file, so a face stored before this existed, or a damaged one, still gets an answer
    path = service.avatar_file(me["id"])
    for stored, maker in ((glb(), "other"), (b"glTF\0\0", "other"), (b"glTF" + b"\0" * 30, "other")):
        path.write_bytes(stored)
        os.utime(path, ns=(path.stat().st_mtime_ns + 10**9,) * 2)  # a new time, as a new upload would have
        assert service._public(service._load()[0])["face"]["maker"] == maker
    broken = glb(skins=[], scenes=5)  # readable, but its scenes are not a list
    path.write_bytes(broken)
    os.utime(path, ns=(path.stat().st_mtime_ns + 10**9,) * 2)
    assert service._public(service._load()[0])["face"] == {"maker": "other", "root": ""}


def test_faces_are_read_safely_and_kept_one_per_file(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # Found in review: a negative root index named the wrong node, a huge JSON part was parsed whole, the face cache
    # kept an entry per upload for ever, and a file deleted mid-listing broke the whole list.
    assert face_of({"nodes": [{"name": "A"}, {"name": "B"}], "scenes": [{"nodes": [-1]}]})["root"] == ""
    monkeypatch.setattr(P, "MAX_GLB_JSON_BYTES", 100)
    assert "too large" in avatar_problem(glb())
    monkeypatch.undo()
    client, service = make(tmp_path, FakeVoices())
    me = client.post("/api/tutor/people", headers=LAB, json={"name": "Me", "body": "M", "avatar": "ryan",
                                                             "voice": "en-GB-ThomasNeural"}).json()
    for _ in range(3):  # three uploads of the same person: one cache entry
        client.post(f"/api/tutor/people/{me['id']}/avatar", headers=LAB, files={"file": ("m.glb", glb(), "model/gltf-binary")})
        path = service.avatar_file(me["id"])
        os.utime(path, ns=(path.stat().st_mtime_ns + 10**9,) * 2)
        client.get("/api/tutor/people", headers=LAB)
    assert list(service._faces) == [f"{me['id']}.glb"]
    assert service._face(tmp_path / "gone.glb", 1) == {"maker": "other", "root": ""}  # deleted after its stat
    assert "gone.glb" not in service._faces  # and not kept for a file that is gone
    assert service.avatar_file(me["id"]).stat().st_mode & 0o777 == 0o644  # readable, as a plain upload was
    real_stat = Path.stat
    monkeypatch.setattr(Path, "stat", lambda self, **k: (_ for _ in ()).throw(FileNotFoundError()) if self.suffix == ".glb"
                        else real_stat(self, **k))
    listed = client.get("/api/tutor/people", headers=LAB).json()["people"][0]
    assert listed["avatar_url"] is None and listed["face"] is None  # the list still loads
    monkeypatch.undo()
    client.delete(f"/api/tutor/people/{me['id']}", headers=LAB)
    assert f"{me['id']}.glb" not in service._faces  # dropped with the person


def test_the_rig_is_the_one_talkinghead_poses() -> None:
    # Found in review: the bones required should be exactly those TalkingHead refuses a model without, no more.
    root = Path(__file__).resolve().parents[2] / "frontend" / "node_modules" / "@met4citizen" / "talkinghead"
    path = root / "modules" / "talkinghead.mjs"
    if not path.exists():
        pytest.skip("the frontend's packages are not installed")
    src = path.read_text(encoding="utf-8")
    block = src[src.index("this.poseTemplates"):src.index("this.posePropNames = [...names]")]
    posed = set(re.findall(r"'([A-Za-z]+[0-9]?)\.(?:rotation|position|quaternion|scale)'", block))
    for side in ("Left", "Right"):  # the arms, legs and fingers it adds in a loop
        posed |= {side + b for b in ("Leg", "UpLeg", "Arm", "ForeArm", "Hand")}
        posed |= {f"{side}{f}{n}" for f in ("HandThumb", "HandIndex", "HandMiddle", "HandRing", "HandPinky")
                  for n in (1, 2, 3)}
    assert set(RIG) == posed


@pytest.mark.parametrize("name", ["mpfb", "avaturn", "avatarsdk"])
def test_the_built_in_faces_pass_the_check(name: str) -> None:
    path = Path(__file__).resolve().parents[2] / "frontend" / "public" / "avatars" / f"{name}.glb"
    if not path.exists():
        pytest.skip("the built-in avatars are downloaded separately (README: Start)")
    assert avatar_problem(path.read_bytes()) is None


def test_wav_length_is_read_from_the_header() -> None:
    assert wav_seconds(wav(2.5)) == pytest.approx(2.5)
    with pytest.raises(ValueError):
        wav_seconds(b"ID3 not a wav file at all, just some bytes padding it out to length..")


def test_people_are_created_changed_given_a_face_and_deleted(tmp_path: Path) -> None:
    client, service = make(tmp_path, FakeVoices())
    listing = client.get("/api/tutor/people", headers=LAB).json()
    assert listing["people"] == [] and "en-GB-SoniaNeural" in listing["standard_voices"] and listing["personal_voice"]["ready"]
    me = client.post("/api/tutor/people", headers=LAB, json={"name": "Durjan", "body": "M", "avatar": "ryan",
                                                             "voice": "en-GB-ThomasNeural"}).json()
    assert me["avatar"] == "ryan" and me["voice"] == "en-GB-ThomasNeural" and me["personal"] is None
    # a face: only a GLB is accepted, and it is served without the lab header, for the 3D loader
    bad = client.post(f"/api/tutor/people/{me['id']}/avatar", headers=LAB, files={"file": ("x.glb", b"not a model", "model/gltf-binary")})
    assert bad.status_code == 400
    scan = client.post(f"/api/tutor/people/{me['id']}/avatar", headers=LAB, files={"file": ("me.glb", glb(["Face"], []), "model/gltf-binary")})
    assert scan.status_code == 400 and "cannot talk" in scan.json()["error"]["message"]
    up = client.post(f"/api/tutor/people/{me['id']}/avatar", headers=LAB, files={"file": ("me.glb", glb(), "model/gltf-binary")})
    assert up.json()["avatar"] == "custom" and f"{me['id']}/avatar.glb?v=" in up.json()["avatar_url"]
    assert client.get(f"/api/tutor/people/{me['id']}/avatar.glb").content.startswith(b"glTF")
    assert client.get("/api/tutor/people/..%2F..%2Fsecret/avatar.glb").status_code == 404
    changed = client.patch(f"/api/tutor/people/{me['id']}", headers=LAB, json={"voice": "en-US-BrianNeural"}).json()
    assert changed["voice"] == "en-US-BrianNeural" and changed["avatar"] == "custom"
    assert client.patch(f"/api/tutor/people/{me['id']}", headers=LAB, json={"voice": "made-up"}).status_code == 400
    assert client.post("/api/tutor/people", json={"name": "x"}).status_code in (400, 403)  # the lab-page guard
    assert client.delete(f"/api/tutor/people/{me['id']}", headers=LAB).json() == {"deleted": me["id"]}
    assert not (tmp_path / "tutor-people" / "avatars" / f"{me['id']}.glb").exists()


def test_a_voice_is_cloned_in_steps_from_consent_to_ready(tmp_path: Path) -> None:
    voices = FakeVoices()
    client, _ = make(tmp_path, voices)
    me = client.post("/api/tutor/people", headers=LAB, json={"name": "Durjan", "body": "M"}).json()
    send = lambda consent, sample: client.post(  # noqa: E731
        f"/api/tutor/people/{me['id']}/voice", headers=LAB, data={"company": "Acme"},
        files={"consent": ("c.wav", consent, "audio/wav"), "sample": ("s.wav", sample, "audio/wav")})
    assert send(wav(8), wav(2)).status_code == 400  # a sample under 5 seconds
    assert send(wav(8), wav(120)).status_code == 400  # over 90
    assert send(b"not audio" * 10, wav(30)).status_code == 400
    started = send(wav(8), wav(30)).json()
    assert started["personal"]["status"] == "consent"
    assert voices.calls[0][0] == "consent" and voices.calls[0][1][1:4] == ("Durjan", "Acme", "en-GB")
    assert send(wav(8), wav(30)).status_code == 409  # busy
    assert client.get(f"/api/tutor/people/{me['id']}/voice", headers=LAB).json()["personal"]["status"] == "consent"
    voices.consent_state = "Succeeded"
    assert client.get(f"/api/tutor/people/{me['id']}/voice", headers=LAB).json()["personal"]["status"] == "voice"
    assert voices.calls[-1][0] == "voice" and voices.calls[-1][1][2] > 1_000_000  # the kept sample was sent
    voices.voice_state = "Succeeded"
    ready = client.get(f"/api/tutor/people/{me['id']}/voice", headers=LAB).json()["personal"]
    assert ready["status"] == "ready" and ready["speaker_profile_id"] == "profile-123" and ready["base_model"] == "PhoenixLatestNeural"
    assert not (tmp_path / "tutor-people" / "samples" / f"{me['id']}.wav").exists()  # the sample is not kept after
    removed = client.delete(f"/api/tutor/people/{me['id']}/voice", headers=LAB).json()
    assert removed["personal"] is None and voices.calls[-1][0] == "delete"
    assert client.get("/api/tutor/personal-voice-token", headers=LAB).json() == {"token": "aad#res#tok", "region": "swedencentral"}


def test_without_approval_cloning_is_refused_with_the_reason(tmp_path: Path) -> None:
    client, _ = make(tmp_path, FakeVoices(ready=False))
    me = client.post("/api/tutor/people", headers=LAB, json={"name": "Sam"}).json()
    r = client.post(f"/api/tutor/people/{me['id']}/voice", headers=LAB, data={"company": "Acme"},
                    files={"consent": ("c.wav", wav(8), "audio/wav"), "sample": ("s.wav", wav(30), "audio/wav")})
    assert r.status_code == 409 and "limited access" in r.json()["error"]["message"]


def test_a_failed_consent_is_reported_and_azure_refusals_are_explained(tmp_path: Path) -> None:
    voices = FakeVoices()
    client, _ = make(tmp_path, voices)
    me = client.post("/api/tutor/people", headers=LAB, json={"name": "Sam"}).json()
    client.post(f"/api/tutor/people/{me['id']}/voice", headers=LAB, data={"company": "Acme"},
                files={"consent": ("c.wav", wav(8), "audio/wav"), "sample": ("s.wav", wav(30), "audio/wav")})
    voices.consent_state = "Failed"
    failed = client.get(f"/api/tutor/people/{me['id']}/voice", headers=LAB).json()["personal"]
    assert failed["status"] == "failed" and "consent" in failed["error"]
    assert "aka.ms/customneural" in explain(403, "")
    assert "region" in explain(400, '{"innererror":{"code":"UnsupportedApiRegion"}}')
    assert issubclass(PersonalVoiceUnavailable, RuntimeError)
