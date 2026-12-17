# 🤝 Contributing to Awesome Developer Portfolios

<div align="center">

![Contributing](https://img.shields.io/badge/Contributions-Welcome-brightgreen?style=for-the-badge)
![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg?style=for-the-badge)
![Issues](https://img.shields.io/badge/Issues-Welcome-blue?style=for-the-badge)

**Thank you for your interest in contributing!**

*Your contributions help developers find inspiration for their next portfolio.*

</div>

---

## 📋 Table of Contents

- [Code of Conduct](#-code-of-conduct)
- [How to Contribute](#-how-to-contribute)
  - [Adding Your Portfolio](#-adding-your-portfolio)
  - [Adding Someone Else's Portfolio](#-adding-someone-elses-portfolio)
  - [Updating Existing Entries](#️-updating-existing-entries)
  - [Reporting Issues](#-reporting-issues)
- [Contribution Guidelines](#-contribution-guidelines)
  - [Portfolio Requirements](#-portfolio-requirements)
  - [Format Standards](#-format-standards)
- [Pull Request Process](#-pull-request-process)
- [Recognition](#-recognition)
- [Questions?](#-questions)
- [Maintainer](#-maintainer)

---

## 📜 Code of Conduct

This project follows the [Contributor Covenant](./CODE_OF_CONDUCT.md). By participating, you agree to:

- 🤝 Be respectful and considerate
- 💬 Use welcoming and inclusive language
- 🎯 Focus on constructive feedback
- 🌍 Respect differing viewpoints
- 🚫 No spam or self-promotion without quality

---

## 🚀 How to Contribute

### ➕ Adding Your Portfolio

1. **Fork the repository** - Click the "Fork" button at the top right
2. **Clone your fork** - `git clone https://github.com/YOUR_USERNAME/awesome-developer-portfolios.git`
3. **Create a branch** - `git checkout -b add-your-name`
4. **Add your portfolio** - Add it to the correct category in README.md
5. **Add the same URL to the index** - Add one entry to `data/portfolios.yml`
6. **Regenerate the index** - Run `npm run generate` (updates the generated stats and unique table in README.md and rewrites `data/portfolios.json`)
7. **Validate** - Run `npm run check`
8. **Commit changes** - `git commit -m "Add: YourName - Stack"`
9. **Push to your fork** - `git push origin add-your-name`
10. **Submit a Pull Request** - Go to the original repo and create a PR

### 👤 Adding Someone Else's Portfolio

Found an awesome portfolio? You can add it too!

1. Make sure it's not already in the list
2. Follow the same process as above
3. Credit the developer properly
4. Note: Open source portfolios are preferred

### ✏️ Updating Existing Entries

If you notice outdated information:

1. Verify the new information is accurate
2. Update the entry with correct details
3. Use commit message: `Update: DeveloperName - What changed`

### 🐛 Reporting Issues

Found a broken link?

1. [Open an issue](https://github.com/KodYazicam/awesome-developer-portfolios/issues/new)
2. Include:
   - Developer name
   - Broken URL
   - New URL (if known)

For phishing or malware, do not open a public issue. Follow [SECURITY.md](./SECURITY.md).

---

## 📏 Contribution Guidelines

### ✅ Portfolio Requirements

**We Accept:**
- ✅ Well-designed developer portfolios
- ✅ Personal websites with good UX
- ✅ Open source portfolios (highly encouraged)
- ✅ Various tech stacks and design styles
- ✅ Creative and unique approaches
- ✅ Portfolios with working links

**We Don't Accept:**
- ❌ Broken or dead links
- ❌ Low-quality or unfinished sites
- ❌ Template-only sites without customization
- ❌ Non-portfolio websites (blogs-only, companies)
- ❌ Sites with inappropriate content
- ❌ Duplicate entries

### 📝 Format Standards

#### Standard Format

```markdown
| [site.com](https://site.com/) | Developer Name | Stack | [🔓](https://github.com/user/repo) |
```

#### With Features

```markdown
| [site.com](https://site.com/) 💎 | Developer Name | Stack | Features | [🔓](https://github.com/user/repo) |
```

#### Icon Usage

| Icon | Meaning | When to Use |
|:----:|---------|-------------|
| 💎 | Exceptional Design | Outstanding design quality |
| 🔓 | Open Source | Has public GitHub repo |
| 🆕 | Recently Added | Added in last 2 weeks |
| 🔥 | Popular/Trending | Well-known in community |
| ✨ | Creative | Unique/artistic approach |
| 🎭 | Animated | Heavy use of animations |
| 🌙 | Dark Theme | Dark mode default |
| ☀️ | Light Theme | Light mode default |
| 📝 | Has Blog | Includes blog section |
| 🌐 | Multi-language | Multiple language support |

#### Data Entry (`data/portfolios.yml`)

Every URL that appears in a portfolio or template table also needs one entry in
`data/portfolios.yml`:

```yaml
- url: "https://site.com/"
  name: "site.com"
  developer: "Developer Name"
  stack: "React, TypeScript"
  style: "Minimal"
  features: "Blog, dark mode"
  github: "https://github.com/user/repo"
  openSource: true
```

| Field | Required | Notes |
|-------|:--------:|-------|
| `url` | ✅ | Unique http(s) URL, exactly as linked in README.md |
| `name` | ✅ | Display name |
| `developer` | ✅ | Person or team behind it |
| `stack` | ❌ | Technologies, comma separated; use one spelling per technology |
| `style` | ❌ | One of `3D`, `Bento`, `Creative`, `Dark`, `Docs`, `Interactive`, `Light`, `Minimal`, `Retro`, `Terminal` |
| `features` | ❌ | Notable features |
| `stars` | ❌ | Star label such as `1k+` or `800+`; requires `github` |
| `price` | ❌ | `Free` or `From $49` |
| `github` | ❌ | Public repository; required when `openSource` is `true` |
| `openSource` | ✅ | `true` only when a public repository is linked |

Run `npm run format` after editing to keep entries sorted and quoted consistently, then `npm run generate` and `npm run check` (formatting, generated table, validation and tests). Comments belong above the first entry: the formatter refuses to run rather than drop a comment placed between entries. `npm run generate` also rewrites `data/portfolios.json`, a machine-readable copy of the same entries - commit it together with the YAML, and never edit it by hand. The scripts need Node.js 22 or newer (see `package.json`).

`npm run links` is an optional network check (it is not part of `npm run check`): it reads the same files as the weekly link workflow, reuses the exclusions in `lychee.toml`, and reports broken URLs. Pass `-- --json` for machine-readable output or `-- --timeout SECONDS --concurrency N` to tune it.

`data/portfolios.json` has the shape `{ "count": N, "portfolios": [...] }` and `data/portfolios.schema.json` is its JSON Schema contract, for tools that consume the list without parsing the YAML subset. `npm run schema` checks the export against that contract (including `count` matching the array length) and is part of `npm run check`. The validator implements the keywords the schema uses (see the top of `scripts/schema.mjs`); a schema keyword it does not enforce fails the check instead of being silently ignored.

`npm run validate` also checks the tables of contents: every in-page anchor must resolve, entries must be unique and in document order, and every main section must be listed. Anchors are checked in Markdown links and in HTML `href` attributes, and a `FILE.md#section` link must name a heading in that file. The README table of contents is generated from its h2/h3 headings: add a heading and run `npm run generate` instead of editing the list by hand. It also rejects malformed Markdown tables (a row with a different number of cells than the header, an empty or repeated header cell, a repeated first cell, or the same URL listed twice in one table) and relative links that no longer resolve to a file in the repository. A style used in `data/portfolios.yml` must have a matching section under "By Design Style" in README.md, and every such section must name one of the canonical styles above.

### 🎯 Quality Standards

1. **Working Link** - URL must be accessible
2. **Good Design** - Visually appealing and professional
3. **Original** - Not a duplicate entry
4. **Relevant** - Must be a developer portfolio
5. **Correct Category** - Place in the right section
6. **Placement** - Put the row in the most relevant section; the generated
   unique index at the bottom of README.md is sorted automatically

---

## 🔄 Pull Request Process

### Before Submitting

- [ ] Portfolio link works
- [ ] Design is professional quality
- [ ] Not already in the list
- [ ] Added to correct category
- [ ] Same URL added to `data/portfolios.yml`
- [ ] `npm run format` run (entries sorted, quoting normalized)
- [ ] `npm run generate` run and the README table committed
- [ ] `npm run check` passes
- [ ] Follows format exactly
- [ ] Placed in the most relevant section (the generated index sorts itself)

### PR Title Format

```
Add: DeveloperName - Stack
Update: DeveloperName - What changed
Fix: Description of fix
Remove: DeveloperName - Reason
```

### PR Description Template

```markdown
## Portfolio Details

- **Developer:** 
- **URL:** 
- **Stack:** 
- **Open Source:** Yes/No (link if yes)
- **Category:** 

## Why This Portfolio?
Brief description of why it's awesome

## Checklist
- [ ] Link works
- [ ] Good design quality
- [ ] Not a duplicate
- [ ] Correct category
- [ ] Added to `data/portfolios.yml` and regenerated the README table
- [ ] `npm run check` passes
- [ ] Format is correct
```

### Review Process

1. **Automated checks** - GitHub Actions runs the test suite, validates the data and the generated README sections, checks the formatting, and runs [lychee](https://github.com/lycheeverse/lychee) on the links (advisory on pull requests, blocking on the weekly schedule). The same checks run locally with `npm run check`.
2. **Maintainer Review** - Quality check
3. **Feedback** - You may be asked for changes
4. **Merge** - Approved PRs are merged

---

## 🏆 Recognition

### Contributors

All contributors are recognized in the following ways:

- Listed in GitHub contributors
- Mentioned in release notes
- GitHub contributor badge

### Add Your Portfolio Badge

Once your portfolio is added, you can use this badge:

```markdown
[![Featured in Awesome Developer Portfolios](https://img.shields.io/badge/Featured%20in-Awesome%20Developer%20Portfolios-blueviolet)](https://github.com/KodYazicam/awesome-developer-portfolios)
```

---

## ❓ Questions?

Have questions about contributing?

1. Check existing [issues](https://github.com/KodYazicam/awesome-developer-portfolios/issues)
2. Open a new issue with the `question` label
3. Join discussions in the Discussions tab

---

## 👤 Maintainer

<div align="center">

| [![KodYazicam](https://img.shields.io/badge/GitHub-KodYazicam-181717?style=for-the-badge&logo=github)](https://github.com/KodYazicam) | [![Instagram](https://img.shields.io/badge/Instagram-kodyazicam-E4405F?style=for-the-badge&logo=instagram&logoColor=white)](https://instagram.com/kodyazicam) |
|:---:|:---:|

</div>

---

<div align="center">

**Thank you for helping make this resource awesome! 🙏**

[![GitHub stars](https://img.shields.io/github/stars/KodYazicam/awesome-developer-portfolios?style=social)](https://github.com/KodYazicam/awesome-developer-portfolios)
[![GitHub followers](https://img.shields.io/github/followers/KodYazicam?style=social)](https://github.com/KodYazicam)

</div>
