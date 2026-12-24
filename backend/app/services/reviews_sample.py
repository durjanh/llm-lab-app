"""Invented reviews of an invented pair of headphones, for diversified search on the vector database page. Reviews
about the battery outnumber the rest, as one complaint often does, so a plain search returns the same point again and
again. Each document holds the reviews on one theme, each under its own heading, so each review is one chunk and its
document is its topic."""
from __future__ import annotations

COLLECTION = "headphone-reviews"

REVIEWS: dict[str, list[str]] = {
    "Battery": [
        "The biggest problem with these headphones is the battery. It is flat after four hours, not the thirty on the box.",
        "Battery trouble from day one. The headphones die halfway through my working day.",
        "My problem is the battery: the headphones lose half their charge overnight while switched off.",
        "After three months the headphones barely hold a charge. A real problem if you travel.",
        "The battery on these headphones is a let-down. Two films and they are dead.",
        "Problems with charging: the headphones sit on the cable all night and still show forty per cent.",
        "These headphones have a battery fault. They switch off at twenty per cent without a warning.",
        "Customers should know the battery problem is real. My headphones last a single commute.",
        "I sent the headphones back over the battery, which ran out before lunch every day.",
        "The replacement headphones had the same battery problem as the first pair.",
        "Poor battery life is the one thing wrong with these headphones, and it spoils them.",
        "The battery problem got worse after the update. The headphones now last three hours.",
        "Charging the headphones takes five hours for four hours of use. That is a problem.",
        "The headphones' battery level jumps from sixty to ten per cent, so I never trust it.",
    ],
    "Comfort": [
        "The headband presses hard on the top of my head and I get a headache within an hour.",
        "The ear cushions are hot and make my ears sweat in summer.",
        "Too tight if you wear glasses. The pads push the arms into the side of my head.",
        "Heavy on the neck after a long call. I take them off between meetings.",
        "The left ear pad split along the seam after six weeks.",
    ],
    "Connection": [
        "Bluetooth drops out whenever my phone is in my back pocket.",
        "They will not stay paired with my laptop and my phone together, though the box says they can.",
        "There is a half-second delay between the picture and the sound when I watch videos.",
        "I have to unpair and pair them again nearly every morning.",
        "The signal breaks up as soon as I walk into the next room.",
    ],
    "Sound": [
        "The bass drowns everything else, so voices in podcasts sound muddy.",
        "There is a faint hiss in quiet passages, worst with noise cancelling on.",
        "Noise cancelling does little on the train. I still hear every announcement.",
        "People on calls say I sound as if I am in a bathroom.",
    ],
    "App": [
        "The app wants an account and my location before it lets me change the volume limit.",
        "The app crashed during an update and the settings I had made were gone.",
        "The equaliser goes back to its default each time I close the app.",
    ],
    "Delivery and returns": [
        "The parcel came ten days late and the box was crushed.",
        "I have waited a month for my refund, and support answers with the same copied message.",
        "They sent the white pair when I ordered black, then charged me for the return.",
    ],
    "Praise": [
        "Lovely warm sound and the best pair I have owned at this price.",
        "Light, comfortable and simple to set up. My daughter uses them for her music lessons.",
        "They fold flat, fit in my bag and have survived a year of daily use.",
    ],
}


def documents() -> dict[str, str]:
    """A document for each theme, its reviews numbered through the whole collection."""
    out, number = {}, 0
    for theme, reviews in REVIEWS.items():
        blocks = []
        for review in reviews:
            number += 1
            blocks.append(f"## Review {number}\n\n{review}")
        out[theme] = "\n\n".join(blocks)
    return out
