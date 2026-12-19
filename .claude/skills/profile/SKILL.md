---
name: profile
description: Check or change the candidate profile, the standing answers, the drafts and the voice guide. Use when the user says /profile, when a form answer looked wrong, or when their details changed. For a first run use /setup instead.
model: claude-sonnet-5-5
effort: high
---

# /profile: check or change the candidate's data

If `data/profile.json` does not exist, this is a first run: use the
`/setup` skill instead.

1. Run `npx jev doctor`. A schema error names the field to fix.
2. Ask what the user wants to change, or which answer on a form was wrong.
3. Make the change in the right place:

   | What was wrong | Where to change it |
   |---|---|
   | A detail about the person: contact, education, dates, work authorization | the matching field in `data/profile.json` |
   | A claim in a written answer, or a missing one | `facts`, `experience` or `projects` in `data/profile.json` |
   | A wrong current employer or years of experience, because a club or a team counted as a job | `"paid": false` on that `experience` entry |
   | How a recurring question is answered (relocation, text messages, notice period, pay, history) | `answers` in `data/profile.json` |
   | How written answers sound | `data/voice.local.md` |
   | The starting draft for a common open question | `data/bank.json` |
   | Which jobs are searched for | `preferences` in `data/profile.json` (below) |
   | Agreements the tool may accept | `preferences.reviewAgreements` and `preferences.approvedAgreements` (below) |

   Optional settings in `preferences`, all left out by default:

   - `searchRequirements`: the person's mandatory search conditions, in
     their own words ("Only summer internships in the United States").
     A job that clearly contradicts them is skipped. Missing detail in a
     posting does not count against it.
   - `excludedCountries`: countries the person will not work in, whatever
     the employer offers (`["Canada"]`). A job is skipped before rating when
     every place it lists is in one of them. An employer based there with a
     job somewhere else is kept, and so is a job that says only "Remote".
   - `levels`: the kinds of role the person wants, `["internship"]`,
     `["new_grad"]` or both. Left out, both. A job of a kind left out is
     skipped: before rating when its title says so or it came only from a
     new-grad list, and by the rating when JEV is sure of its level.
   - `internshipYear`: the year of the internship they want, when it is not
     the year they graduate. The term questions use it; graduation stays
     the real date.
   - `reviewAgreements: true`: every agreement, acknowledgment or consent
     waits for the person, even routine ones.
   - `acceptedAgreements`: kinds of acknowledgment the person approved for
     every posting, even with `reviewAgreements`: `"privacy"` (an applicant
     privacy notice or data processing notice), `"workplace"` (that the
     job is on site, in the office, hybrid, or in a city to move to) and
     `"terms"` (the application's terms and conditions or terms of use). One
     that also gives something up, such as arbitration or a background
     check, still waits for them.
   - `approvedAgreements`: answers the person approved for one posting:
     `{ "jobId", "label", "value" }`, with the field's label as the form
     shows it and the option they chose ("checked" for a tick box). Add one
     only when the person said yes to that exact agreement on that job.

   `requiresSponsorshipElsewhere` in `workAuthorization` may be left out;
   then the tool never answers a question about it and sends it to review.

   The full list of questions the profile answers is in
   [../setup/questions.md](../setup/questions.md).
4. Run `npx jev doctor` again, then rehearse the form that was
   wrong: `npx jev apply --dry <job id>`.

Things to know:

- Any change to the profile, the drafts or the voice guide makes the tool
  forget its remembered answers, so the next run asks Claude again with the
  corrected facts. That is on purpose.
- Anything not in `facts`, `experience`, `projects` or `answers` will never
  appear in an application.
- These files are git-ignored. Never commit them.
