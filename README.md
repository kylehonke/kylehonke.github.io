# Personal Website

A professional portfolio website built with React, Vite, and Vanilla CSS. Features automated daily stats fetching via GitHub Actions and seamless 
integration with multiple third-party APIs.

<h3 align="center">Check it out <a href="https://kylehonke.github.io/">Here</a></h3>

## Nintendo activity

The [Gaming card](docs/nintendo-activity.png) shows up to five Switch and Switch 2 titles per tab. The daily **Fetch Gaming Stats** workflow reads Nintendo Store Play Activity on `main` at 00:00 UTC. Nintendo’s [sync delay](https://en-americas-support.nintendo.com/app/answers/detail/a_id/68647/) can be a day. The [unofficial API](https://pkg.go.dev/github.com/robtme/nintendo-go) may change.

### Connect the account

**Review the public data first.** The first import publishes all visible games returned by Nintendo, including older systems, to [the history archive](public/nintendo-full-history.json) and Git history. It keeps titles, IDs, platform totals in minutes and last-played dates. Hiding a title later or disconnecting the account leaves previously published records intact.

1. In [repository environments](https://github.com/kylehonke/kylehonke.github.io/settings/environments), create or edit **nintendo**. Under deployment branches and tags, choose **Selected branches and tags**. Add only the branch `main`, with no tag rules. A required reviewer would pause automatic runs.
2. Use a trusted checkout, Node 24 and [GitHub CLI](https://cli.github.com/) signed into this repository’s admin account. Run `node scripts/setup-nintendo.js --save` in a private local terminal. Omit `--save` for a dry run that requires no GitHub setup.
3. Open the printed Nintendo sign-in link and copy the link address of **Select this person** into the hidden prompt. Clear the clipboard afterwards. Never send the callback or session in chat or put it in a command, issue, log or file. The Store app’s sign-in scopes include profile, email and linked account access. Treat the session as an account credential.
4. Compare the local preview to the Store app. Check both systems, hours, the most recent dates and the count of accepted thumbnails. Confirm only if the account and results look correct. The helper verifies the environment rule and passes the session through standard input to `gh secret set` as the **environment secret** `NINTENDO_SESSION_TOKEN`. This command targets `kylehonke/kylehonke.github.io`.
5. Once merged, run [Fetch Gaming Stats](https://github.com/kylehonke/kylehonke.github.io/actions/workflows/fetch-stats.yml) on `main`. Check both lists, thumbnails and the archive against Nintendo. A repeat with unchanged data should skip the commit and deployment.

### Refresh and recovery

Only the read-only collection job receives the Nintendo session. It passes a sanitized list through a one-day workflow artifact. Review changes to collector code and workflows before merging. The publisher caches approved public cover art, updates the full archive, and writes both lists and total minutes across all archived titles to `public/stats.json`. The total never decreases, and the card rounds it up to whole hours. A change outside the top five still triggers a deployment.

- The archive retains the highest minutes per title and platform. For a title ID on multiple systems, the largest total is used until independent counters can be confirmed. Recents use the actual play date in America/Chicago. The archive order preserves same-day recency without publishing timestamps.
- Missing credentials or a failed import leave prior results available. Until the first import, Gaming shows the original three platforms. If authorization expires, repeat the save step. Delete the environment secret to stop collection.
- If the archive is missing or corrupt, restore its last valid version from Git before retrying. Never reset a populated archive to an empty list.
