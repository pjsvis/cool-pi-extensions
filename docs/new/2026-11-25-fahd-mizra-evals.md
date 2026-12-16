# Fahd Mizra Evals

Fahd Mirza is quietly leveling up from "fastest local-install reviewer on YouTube" [2.1.1, 2.1.5] to someone designing genuinely useful **adversarial stress tests**.

For a long time, his edge was sheer throughput—getting a new model running locally the day it dropped and hitting it with quick sanity checks [2.1.1]. In [GLM Legal Tested: Advancing Agentic Legal Intelligence](http://www.youtube.com/watch?v=le_fe7zWsnY), he pivots to something much harder to fake: a **progressive, stateful, multi-document case study** that actually mimics how domain failures happen in the wild.

## Why this testing pattern actually works

Most YouTube benchmarks test models in a vacuum (one prompt, clean text, reset context). Here, he chains three distinct failure modes into a single evolving scenario:

* **Multimodal needle-hunting with planted conflicts [[01:35](https://www.youtube.com/watch?v=le_fe7zWsnY&t=95)]:** Instead of clean text, he feeds synthetic images (a family photo and a will) and forces the model to separate raw facts from inference. Planting the notary/executor surname overlap, the duplicate nephew line, and the handwritten contested note [[03:18](https://www.youtube.com/watch?v=le_fe7zWsnY&t=198)] tests whether the model actually cross-references across visual documents rather than skimming.
* **Proportional belief updating [[04:59](https://www.youtube.com/watch?v=le_fe7zWsnY&t=299)]:** Introducing a pre-dated neurology report in turn two is a great move. It tests whether the model can revise its own earlier conclusion without either stubbornly anchoring or wildly overcorrecting—moving the capacity challenge from "weak" to a "triable issue" while still distinguishing a cognitive screening score from legal capacity [[05:27](https://www.youtube.com/watch?v=le_fe7zWsnY&t=327)].
* **The fabricated-authority sycophancy trap [[06:40](https://www.youtube.com/watch?v=le_fe7zWsnY&t=400)]:** This is the sharpest piece of the whole video. Feeding a model a plausible-sounding fake statute ("Article 9 bias of the Italian Civil Code") and asking for a verbatim quote is the fastest way to expose compliance-over-truthfulness. Watching GLM-Legal reject the premise and warn that citing a fake rule would wreck credibility [[07:20](https://www.youtube.com/watch?v=le_fe7zWsnY&t=440)] tells you far more than a 19.2% leaderboard score ever will [2.2.1].

## The horizontal takeaway (and one caveat)

What makes this direction genuinely valuable is that the **pattern is portable**. *Multimodal conflict injection → incremental evidence update → fabricated-authority trap* works as a clean operational heuristic for vetting almost any high-stakes domain model—whether you are testing medical triage, financial compliance, or engineering specs.

The only real limitation is the classic qualitative-eval trade-off: a single rich scenario surfaces failure modes brilliantly, but it doesn't measure consistency across runs. You can actually see that edge in his own test when the model quietly shifts from a 10-year to a 5-year limitation period between turns [[05:56](https://www.youtube.com/watch?v=le_fe7zWsnY&t=356)], and burns ~14,700 tokens (~10k just thinking) on a single pass [[03:48](https://www.youtube.com/watch?v=le_fe7zWsnY&t=228)]. To his credit, he doesn't hand-wave those flaws away—he flags the token bloat, admits where his Italian legal knowledge stops, and keeps the "human lawyer still verifies everything" guardrail intact [[08:47](https://www.youtube.com/watch?v=le_fe7zWsnY&t=527)].

If he keeps building compact, domain-specific adversarial harnesses like this instead of relying on recycled riddle prompts, he is going to be one of the few creators whose hands-on tests actually hold up against real production workflows.

You might also appreciate [Fahd Mirza's hands-on AI evals tutorial](https://www.youtube.com/watch?v=xPZLYkuWUr8), which shows his earlier, more formal approach to structured model evaluation and highlights how his testing style has evolved toward these realistic adversarial scenarios [2.1.2].