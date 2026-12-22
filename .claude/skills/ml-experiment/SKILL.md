---
name: ml-experiment
description: Rules for ChangeScope's dataset, feature, training and evaluation work (M07). Use when generating the commit dataset, computing the 25 features, training or comparing models, or reporting results.
---

# ML work

**Data**
- Follow SRS §4.6 for choosing repositories, sampling and labelling, and SRS §4.2 for the change category.
- Cover server, client and mixed commits. Report counts and class balance for each, never only a total.
- Dataset runs take many hours: process commits in parallel, save after each one, and continue after an interruption.
- Each row records repository, parent SHA, head SHA, commit time, layers, file types, label, label source, engine version and feature-schema version.
- A commit's features may use only what was known at that commit. Later fixes decide the label and nothing else.
- Recent commits have had less time for bugs to be found. Leave out commits younger than the agreed observation window rather than labelling them clean.
- SZZ labels are estimates (AC-08). Check a random sample by hand and report the error rate.

**Features**
- The engine computes the 25 features in one place, for training and for live use (NFR-08). Never reimplement one in Python.
- Test each formula with an example worked out by hand.
- A missing value stays missing and is recorded. It never becomes 0.

**Training**
- Split by time, not at random. Keep a whole repository aside when the data allows.
- Fit PCA, scaling and thresholds on the training part only. Tune on validation. Use the test part once, at the end.
- Train one model and evaluate server, client and mixed changes separately.
- Compare Models A, B and C on identical splits (SRS §4.5).

**Reporting**
- Give precision, recall, F1, PR-AUC, Brier score and the confusion matrix, with sample counts and class balance per layer. Include the score of a trivial baseline.
- A category counts as validated only by the rule in SRS §4.5. If one fails, say so plainly.
- Do not call the score a probability unless calibration was tested.
- Save configuration, seed, data version and results together. Report disappointing results as they are.
