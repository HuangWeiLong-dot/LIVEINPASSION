<div align="center">

<a href="docs/readme-wordmark-light.svg#gh-light-mode-only"><img src="docs/readme-wordmark-light.svg#gh-light-mode-only" alt="LIVEINPASSION" width="600"></a><a href="docs/readme-wordmark-dark.svg#gh-dark-mode-only"><img src="docs/readme-wordmark-dark.svg#gh-dark-mode-only" alt="LIVEINPASSION" width="600"></a>

<br>

*For the things I don't want to forget.*

[**ENTER ↗**](https://liveinpassion.me)

[THRESHOLD](https://liveinpassion.me/threshold) · [ECHOES](https://liveinpassion.me/echoes) · [REVERIE](https://liveinpassion.me/reverie) · [AFTERIMAGE](https://liveinpassion.me/afterimage) · [CONTINUUM](https://liveinpassion.me/continuum) · [INDIVIDUATION](https://liveinpassion.me/individuation) · [MARGINALIA](https://liveinpassion.me/marginalia)

---

<a href="docs/readme-echoes-footer-light.svg#gh-light-mode-only"><img src="docs/readme-echoes-footer-light.svg#gh-light-mode-only" alt="LIVEINPASSION. Be Brave. Be Genuine. Be Humble. © 2026 LIVE IN PASSION. Vincent Waylon Huang." width="320"></a><a href="docs/readme-echoes-footer-dark.svg#gh-dark-mode-only"><img src="docs/readme-echoes-footer-dark.svg#gh-dark-mode-only" alt="LIVEINPASSION. Be Brave. Be Genuine. Be Humble. © 2026 LIVE IN PASSION. Vincent Waylon Huang." width="320"></a>

</div>

<details>
<summary>Project structure</summary>

| Directory | Purpose |
| --- | --- |
| [app](app/) | Public Vue website, source, build scripts, and [public assets](app/public/) |
| [admin](admin/) | Content management interface |
| [worker](worker/) | Cloudflare CMS API and deployment |
| [backend](backend/) | Independent Express API service |
| [docs](docs/) | Architecture, changelog and project documentation |
| [tools](tools/) | Admin verification and asset-generation utilities |
| [archive](archive/) | Historical site, prototypes, source archive and old verification tools |

Development: `cd app && npm ci && npm run dev`.

Production: `cd app && npm run build`. Vite copies `app/public/` and emits the full-content preload manifest; the post-build script generates route documents and metadata. The GitHub Actions workflow deploys `app/dist/`.

Local-only music and generated/agent artifacts are excluded from version control and deployment. See [archive/README.md](archive/README.md).

</details>
