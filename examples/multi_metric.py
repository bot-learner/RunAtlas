"""Log two synthetic runs to the RunAtlas server selected by RUNATLAS_URL."""
from math import exp, sin
from random import Random

import runatlas


HANDS = ["Allegro", "Shadow", "LEAP", "Inspire", "Ability", "Barrett"]
PANELS = {
    "Total Loss": ["train/loss", "val/loss"],
    "Reconstruction": ["train/rec", "val/rec"],
    "Penetration (mm)": HANDS,
}


def record(url=None):
    for i, name in enumerate(["Baseline", "Tuned"]):
        rng = Random(42 + i)
        with runatlas.init(project="hand-tracking", name=name, panels=PANELS,
                           url=url, capture_environment=False, console=False) as run:
            rows = []
            for step in range(1, 401):
                decay = exp(-step / (110 - 32 * i))
                loss = 0.18 - 0.10 * i + 1.2 * decay
                rec = 0.07 - 0.04 * i + 0.45 * decay
                metrics = {"train/loss": loss + rng.gauss(0, 0.017),
                           "train/rec": rec + rng.gauss(0, 0.008)}
                if step % 8 == 0:
                    metrics["val/loss"] = loss + 0.13 + rng.gauss(0, 0.013)
                    metrics["val/rec"] = rec + 0.06 + rng.gauss(0, 0.005)
                for j, hand in enumerate(HANDS):
                    metrics[hand] = (0.25 + j * 0.17 + (0.65 + 0.11 * j) * decay
                                     + 0.025 * sin(step / 13 + j) + rng.gauss(0, 0.006)) * (1 - 0.22 * i)
                rows.append({"step": step, "metrics": metrics})
            run.log_batch(rows)
            print(run.url)


if __name__ == "__main__":
    record()
