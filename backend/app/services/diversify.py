"""Diversified search: choosing a top k that covers several topics, instead of the k nearest chunks, which can all say
the same thing. Topic sampling follows Azure AI Search's topic graph (preview), as Microsoft documents it; maximal
marginal relevance (MMR) is the older method, which needs no topics.

These are plain functions over a pool of candidates already read from the database, so they work with any store. A
"topic" is a centre: the average of its chunks' vectors. Candidates are named by their place in the pool, which is in
order of similarity to the question.
"""
from __future__ import annotations

import numpy as np

DEFAULT_FACTOR = 0.2  # Azure's default for its "diverse" kind, and the only one for "balanced"
STARTS = 10  # k-means runs from different starting points, of which the best is kept
ROUNDS = 25  # passes in each run; it stops sooner, once no vector changes group


def unit(vectors: np.ndarray) -> np.ndarray:
    """Each row scaled to length 1, so a dot product is a cosine similarity. A row of zeros stays zeros."""
    lengths = np.linalg.norm(vectors, axis=1, keepdims=True)
    return vectors / np.where(lengths == 0, 1, lengths)


def nearest(vectors: np.ndarray, middles: np.ndarray) -> np.ndarray:
    """Each vector's closest centre, by cosine similarity. Only the centres need scaling to length 1: a vector's own
    length changes its score with every centre alike, so not which one is closest."""
    return np.argmax(vectors @ unit(middles).T, axis=1)


def centres(vectors: np.ndarray, labels: list[str]) -> tuple[list[str], np.ndarray]:
    """The topics' names, and each one's centre: the average of the vectors with that label."""
    names = sorted(set(labels))
    given = np.array(labels)
    return names, np.array([vectors[given == name].mean(axis=0) for name in names])


def grouped(vectors: np.ndarray, count: int) -> list[str]:
    """A label for each vector, found from the vectors alone with k-means: "Group 1" is the first vector's group, and
    so on. The average vector is taken away first, because text embeddings all lean the same way and it is the
    differences that tell subjects apart. The best of several starts is kept, from a fixed seed, so the same vectors
    always give the same groups."""
    points = unit(vectors - vectors.mean(axis=0))
    rng = np.random.default_rng(0)
    best_fit, best = -np.inf, np.zeros(len(points), dtype=int)
    for _ in range(STARTS):
        chosen = [int(rng.integers(len(points)))]
        while len(chosen) < count:  # k-means++: a vector unlike the centres so far is more likely to be the next one
            distance = np.clip(1 - (points @ points[chosen].T).max(axis=1), 0, None)
            distance[distance < 1e-9] = 0  # a copy of a centre is not a new one
            if not distance.any():  # fewer different vectors than groups asked for
                break
            chosen.append(int(rng.choice(len(points), p=distance / distance.sum())))
        middles, groups = points[chosen], None
        for _ in range(ROUNDS):
            now = nearest(points, middles)
            if groups is not None and np.array_equal(now, groups):
                break
            groups = now
            middles = np.array([points[groups == i].mean(axis=0) if (groups == i).any() else middles[i]
                                for i in range(len(middles))])
        fit = float((points * unit(middles)[groups]).sum())
        if fit > best_fit:
            best_fit, best = fit, groups
    order = {int(g): n for n, g in enumerate(dict.fromkeys(best.tolist()), 1)}
    return [f"Group {order[int(g)]}" for g in best]


def topics_of(vectors: np.ndarray, sources: list[str], groups: int | None) -> tuple[list[str], list[int]]:
    """The topics' names, and each vector's topic as a place in that list: its nearest centre. Topics start from the
    document each vector came from, or from `groups` groups found in the vectors."""
    names, middles = centres(vectors, grouped(vectors, groups) if groups else sources)
    return names, nearest(vectors, middles).tolist()


def diverse(relevance: list[float], topics: list[int], k: int, factor: float) -> list[int]:
    """Topic sampling. In each round the topic with the most relevant candidate left gives that candidate, and every
    other topic gives its best one if that is within `factor` (a relative drop, 0 to 1) of the leader's. At 0 this is
    plain similarity order; the higher it is, the weaker the results other topics may add."""
    waiting: dict[int, list[int]] = {}
    for place, topic in enumerate(topics):  # the pool is in order of relevance, so each queue is too
        waiting.setdefault(topic, []).append(place)
    picked: list[int] = []
    while waiting and len(picked) < k:
        leader = min(waiting, key=lambda t: waiting[t][0])
        lead = relevance[waiting[leader][0]]
        floor = lead - factor * abs(lead)  # abs: a drop is downwards when the similarity is below zero too
        giving = [t for t, queue in waiting.items() if t == leader or relevance[queue[0]] >= floor]
        picked += sorted(waiting[t].pop(0) for t in giving)
        waiting = {t: queue for t, queue in waiting.items() if queue}
    return picked[:k]


def balanced(relevance: list[float], topics: list[int], k: int) -> list[int]:
    """The most similar results and the topic-sampled ones, in turn, each candidate once."""
    sampled = diverse(relevance, topics, k, DEFAULT_FACTOR)
    in_turn = [place for pair in zip(range(len(relevance)), sampled) for place in pair]
    return list(dict.fromkeys(in_turn))[:k]


def mmr(vectors: np.ndarray, relevance: list[float], k: int, weight: float) -> list[int]:
    """Maximal marginal relevance: each pick scores weight x its relevance, less (1 - weight) x its likeness to the
    closest result already picked. At 1 this is plain similarity order. It needs no topics, only the vectors."""
    points, worth = unit(vectors), np.array(relevance)
    likeness = np.full(len(points), -np.inf)  # to the closest pick so far; nothing is picked yet
    left = np.ones(len(points), dtype=bool)
    picked: list[int] = []
    while left.any() and len(picked) < k:
        score = weight * worth - (1 - weight) * likeness if picked else worth
        best = int(np.argmax(np.where(left, score, -np.inf)))
        picked.append(best)
        left[best] = False
        likeness = np.maximum(likeness, points @ points[best])
    return picked
