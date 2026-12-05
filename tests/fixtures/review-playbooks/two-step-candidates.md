---
name: Two step candidates
when: A pull request that adds functions.
review: both
---

{extra}

## Step 1: find candidates

Find each function that the pull request adds and that has more than three parameters. Write one finding for each function to the findings file, with severity should-fix, at the line of the function name. Write the findings file with status running.

## Step 2: check the candidates

Check each finding again in the code at the head SHA. Remove a finding when the function is not added by the pull request or has three parameters or less. Keep the id of each finding that stays. Then write the findings file with status done.
