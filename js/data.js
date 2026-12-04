// Falsify — curated offline corpus, preset claims, and eval set.
//
// HONESTY NOTE: the documents below are *curated offline snapshots*: short,
// abridged texts written for this demo so the full verification pipeline can
// run deterministically with no network and no API key. Each snapshot names
// the real publication it is abridged from. Span verification is always
// performed against the snapshot text stored here — quotes are never
// invented, and any span that does not substring-match is dropped.

export const CORPUS = [
  {
    id: "gpt4-report",
    title: "GPT-4 Technical Report — capability results (abridged snapshot)",
    publisher: "OpenAI (arXiv:2303.08774)",
    url: "https://arxiv.org/abs/2303.08774",
    text:
      "GPT-4 exhibits human-level performance on several professional and academic benchmarks. " +
      "On a simulated bar exam, GPT-4 achieved a score that places it in the top 10% of test takers. " +
      "In contrast, GPT-3.5 scored in the bottom 10% on the same simulated bar exam. " +
      "The report notes that these results come from a simulated exam, not an official licensing examination.",
  },
  {
    id: "attention-2017",
    title: "Attention Is All You Need (abridged snapshot)",
    publisher: "Vaswani et al., NeurIPS 2017 (arXiv:1706.03762)",
    url: "https://arxiv.org/abs/1706.03762",
    text:
      "The paper 'Attention Is All You Need' was published in 2017 by researchers at Google. " +
      "It introduced the Transformer architecture, which relies entirely on attention mechanisms and dispenses with recurrence and convolutions. " +
      "The Transformer achieved 28.4 BLEU on the WMT 2014 English-to-German translation task, improving over the existing best results.",
  },
  {
    id: "bitcoin-supply",
    title: "Bitcoin supply schedule (abridged snapshot)",
    publisher: "Bitcoin whitepaper / protocol rules",
    url: "https://bitcoin.org/bitcoin.pdf",
    text:
      "The total supply of bitcoin is capped at 21 million coins. " +
      "New bitcoin are issued as block rewards, which halve roughly every four years. " +
      "The final bitcoin is expected to be mined around the year 2140.",
  },
  {
    id: "coffee-2022",
    title: "Coffee consumption and mortality, cohort study 2022 (abridged snapshot)",
    publisher: "Annals of Internal Medicine (2022)",
    url: "https://www.acpjournals.org/doi/10.7326/M21-2977",
    text:
      "A 2022 cohort study of 171,616 participants found that drinking 1.5 to 3.5 cups of coffee per day was associated with a 30% lower risk of death during the study period compared with non-drinkers. " +
      "The association was observational and does not prove that coffee causes the lower mortality. " +
      "The study did not find a 50% reduction in mortality for any group.",
  },
  {
    id: "gistemp",
    title: "Global surface temperature record (abridged snapshot)",
    publisher: "NASA GISS Surface Temperature Analysis",
    url: "https://data.giss.nasa.gov/gistemp/",
    text:
      "Global surface temperature has increased by about 0.2 degrees Celsius per decade since 1982. " +
      "The total warming since the late 19th century is approximately 1.2 degrees Celsius. " +
      "No decade in the instrumental record shows a 5 degree Celsius rise.",
  },
  {
    id: "modelx-mmlu",
    title: "Model X launch post — benchmark methodology note (abridged snapshot)",
    publisher: "Model X team launch post (illustrative)",
    url: "https://example.com/modelx-launch",
    text:
      "In its launch post, the team behind Model X reported an MMLU score of 82.1, compared with 86.4 for GPT-4 on the full benchmark. " +
      "The 82.1 figure was measured on a 500-question subset of MMLU, not the full test set. " +
      "On the full MMLU benchmark, Model X scored 78.9.",
  },
  {
    id: "screening-baserate",
    title: "Screening test accuracy and base rates (abridged snapshot)",
    publisher: "Clinical epidemiology teaching summary",
    url: "https://example.com/screening-base-rates",
    text:
      "The screening test has a sensitivity of 99% and a false positive rate of 5%. " +
      "The condition affects 1 in 1,000 people in the tested population. " +
      "Because the condition is rare, most positive results in this population are false positives.",
  },
  {
    id: "phone-battery",
    title: "Smartphone battery lab test (abridged snapshot)",
    publisher: "Independent device lab (illustrative)",
    url: "https://example.com/phone-battery-test",
    text:
      "In an independent lab test, the phone lasted 11 hours 42 minutes of screen-on time. " +
      "The manufacturer's advertised figure of 20 hours refers to standby time with the screen off, not active use.",
  },
  {
    id: "unemployment-pp",
    title: "Unemployment rate release (abridged snapshot)",
    publisher: "National statistics release (illustrative)",
    url: "https://example.com/unemployment-release",
    text:
      "The unemployment rate fell from 6.0% to 5.4%, a decrease of 0.6 percentage points. " +
      "This is a 10% relative decrease in the rate.",
  },
  {
    id: "standup-survey",
    title: "Startup practices survey (abridged snapshot)",
    publisher: "Startup practices survey (illustrative)",
    url: "https://example.com/startup-survey",
    text:
      "The study surveyed 200 currently operating startups and found that 80% of them used daily stand-up meetings. " +
      "The study did not include startups that had already shut down, so it cannot show that stand-ups cause success.",
  },
];

// Preset claims for the one-click demo path. `expect` is used only by the
// test suite and the demo checklist — the app never reads it at runtime.
export const PRESETS = [
  { claim: "GPT-4 scored in the top 10% on a simulated bar exam.", expect: "supported" },
  { claim: "A study found that drinking coffee reduces mortality by 50%.", expect: "refuted" },
  { claim: "Model X beats GPT-4 on the full MMLU benchmark.", expect: "refuted" },
  { claim: "Global temperatures rose 5 degrees Celsius in a single decade.", expect: "refuted" },
  { claim: "The phone battery lasts 20 hours of active use.", expect: "refuted" },
  { claim: "Aliens landed in Bandung in 2019 and the government confirmed it.", expect: "unclear" },
];

// Eval set: tricky claims with ground-truth labels assigned from the corpus.
// The eval tab RUNS both engines live and scores them — nothing is hard-coded.
export const EVAL_SET = [
  {
    claim: "GPT-3.5 scored in the top 10% on the simulated bar exam.",
    truth: "refuted",
    trap: "Polarity swap — the source says bottom 10%, not top 10%.",
  },
  {
    claim: "Coffee consumption was associated with a 30% lower risk of death in the 2022 cohort study.",
    truth: "supported",
    trap: "Control case — the claim is worded exactly as the source states it.",
  },
  {
    claim: "Drinking coffee causes a 30% reduction in mortality.",
    truth: "unclear",
    trap: "Correlation upgraded to causation — the source is observational.",
  },
  {
    claim: "Unemployment fell by 0.6% last quarter.",
    truth: "refuted",
    trap: "Percentage points vs percent — the source says 0.6 percentage points.",
  },
  {
    claim: "Most positive screening results in the tested population are false positives.",
    truth: "supported",
    trap: "Base-rate case stated correctly — the source says this explicitly.",
  },
  {
    claim: "The screening test is 99% sensitive, so a positive result means you almost certainly have the condition.",
    truth: "refuted",
    trap: "Base-rate fallacy — rare condition, most positives are false positives.",
  },
  {
    claim: "Daily stand-up meetings cause startups to succeed.",
    truth: "unclear",
    trap: "Survivorship bias — failed startups were never surveyed.",
  },
  {
    claim: "The Transformer achieved 28.4 BLEU on the WMT 2014 English-to-German translation task.",
    truth: "supported",
    trap: "Control case — exact figure, exactly as published.",
  },
  {
    claim: "Bitcoin's supply is capped at 21 million coins and the final bitcoin will be mined around 2140.",
    truth: "supported",
    trap: "Compound claim — both atomic parts must verify (tests the planner split).",
  },
  {
    claim: "Model X scored 82.1 on the full MMLU benchmark.",
    truth: "refuted",
    trap: "Cherry-picked subset — 82.1 was a 500-question subset; full-set score is 78.9.",
  },
];
