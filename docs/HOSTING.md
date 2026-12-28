# Optional free hosting for the replay

No deployment was performed. The command-line application runs locally. The static viewer works by opening `site/index.html` directly after extraction. Its embedded synthetic evidence is an offline rehearsal only and does not satisfy the Meko requirement.

## GitHub Pages on a public repository

GitHub documents Pages support for public repositories on GitHub Free. The simplest approach is to publish only the two reviewed files in `site/` using a separate public Pages repository or a dedicated `gh-pages` branch. Confirm the free option is available before proceeding. No custom domain or paid product is needed.

1. Inspect `site/index.html` and `site/.nojekyll`. The HTML embeds the trace and audit. Anyone with the published URL can read all embedded data. Use only the reviewed synthetic rehearsal. Do not copy `out/`, `.relay/`, environment settings, a real datapack export or credentials.
2. After the operator authorizes public hosting, place those two files at the root of the intended publishing branch. Keep the full source repository separate from the publishing root.
3. In that repository, open **Settings → Pages**. Under **Build and deployment**, choose **Deploy from a branch**, the publishing branch and **/(root)**, then save. Use the provided HTTPS address when the build completes.
4. Check the URL in a logged-out browser. Select D01, click L01, open Metrics and download the audit. Verify that the rehearsal disclosure remains visible and that no external service is contacted by the viewer. Verify it on a phone as well.

The static page cannot run Node, access live Meko or perform sign-off. Run the actual CLI locally with an authorized environment for the submission recording. Keep the public source README, official demo recording and confirmed live evidence separate from the optional preview.

[GitHub Pages availability](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) · [Publishing source configuration](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
