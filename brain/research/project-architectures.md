---
title: Which 10 project types should project mapping know, and how is each one laid out?
status: draft           # waiting for matt; then open | answered | superseded
project_types: [full-stack-web, backend-api, web-frontend, mobile, desktop, cli-scripts, library-sdk, data-ml, devops-infra, game-dev]
asked: 2026-12-17
re_check: 2027-08-01    # after the 2027 developer surveys come out
decision: <none yet>    # proposed below, waiting for matt
feeds: project mapping (the type list, the detection signals and the layout advice used when a project is uploaded)
---
## Question
When a project is uploaded, which of 10 common project types is it, is its folder layout right for its goal, and if not, which proven layout should the board suggest? Knowing this changes the facts Claude gets about a folder, the plan it writes from a goal, and the advice shown when goal and code do not match.

## Sources, best first
Rank: primary data > study with method > vendor doc > blog or talk. I did not open any page. Everything below comes from search summaries, our reference notes and my own knowledge. Check a number on its page before it goes into the UI or a prompt.

Primary data
1. Our reference repos, `brain/references/*.md`: 22 notes that tag real repos with a project type. Read through our notes only; the repos were not opened in this run.

Study with method
2. Stack Overflow Developer Survey 2025, developer type. Self-selected survey, more than 49,000 answers from 177 countries. https://survey.stackoverflow.co/2025/work
3. Stack Overflow Developer Survey 2024, developer type. https://survey.stackoverflow.co/2024/developer-profile/
4. JetBrains State of Developer Ecosystem 2025. 24,534 developers after cleaning. I could not find its app-type chart in search. https://devecosystem-2025.jetbrains.com/
5. JetBrains State of Developer Ecosystem 2024: where developers' code runs (more than one answer allowed). https://www.jetbrains.com/lp/devecosystem-2024/
6. JetBrains State of Developer Ecosystem 2021: types of application developed. https://www.jetbrains.com/lp/devecosystem-2021/
7. GitHub Octoverse 2025: languages by monthly contributors, new repositories, AI repositories. https://github.blog/news-insights/octoverse/octoverse-a-new-developer-joins-github-every-second-as-ai-leads-typescript-to-1/

Vendor docs (how the makers say to structure a project)
8. Go, "Organizing a Go module": `cmd/` for programs, `internal/` for code others must not import. https://go.dev/doc/modules/layout
9. Python Packaging User Guide, "src layout vs flat layout". https://packaging.python.org/discussions/src-layout-vs-flat-layout/
10. Android, "Guide to app architecture": UI layer and data layer required, domain layer optional, one-way data flow. https://developer.android.com/topic/architecture
11. Angular style guide: folders by feature, tests next to the code. https://angular.dev/style-guide
12. Electron process model: main process, preload, renderer; do not expose all of `ipcRenderer`. https://www.electronjs.org/docs/latest/tutorial/process-model
13. HashiCorp, "Standard Module Structure": `main.tf`, `variables.tf`, `outputs.tf`, `modules/`, `examples/`. https://developer.hashicorp.com/terraform/language/modules/develop/structure
14. Unity Entities manual: entities are ids, components are data, systems are logic. https://docs.unity3d.com/Packages/com.unity.entities@1.3/manual/concepts-ecs.html
15. Godot best practices: self-contained scenes; keep assets near the scenes that use them. https://docs.godotengine.org/en/stable/tutorials/best_practices/scene_organization.html
16. Microsoft, "Common web application architectures": layered and Clean Architecture (ApplicationCore, Infrastructure, Web). https://learn.microsoft.com/dotnet/architecture/modern-web-apps-azure/common-web-application-architectures
17. Nx folder structure and Turborepo workspaces: `apps/` plus `packages/` (or `libs/`). https://nx.dev/docs/concepts/decisions/folder-structure and https://turborepo.dev/docs/guides/workspaces
18. Cookiecutter Data Science: raw data never edited, numbered notebooks, reusable code in `src/`. https://cookiecutter-data-science.drivendata.org/

Blog or talk
19. Martin Fowler, "MonolithFirst" and "Microservice Premium": most microservice successes started as a monolith that was split later. https://martinfowler.com/bliki/MonolithFirst.html
20. golang-standards/project-layout: widely copied, and it says itself that it is not an official standard. https://github.com/golang-standards/project-layout

Lowest: my own knowledge of framework defaults (Rails, Django, Laravel, Next.js, Flutter, SwiftUI, Unreal, cobra, click, dbt). Layout trees below that no source above covers come from there.

## Claim
**Web work leads.** All three surveys agree on that much. Stack Overflow 2025 puts full-stack developers first (about 27% of all answers) and back-end second (14.2%). In 2024 the figures were 30.7% full-stack, 16.7% back-end and 5.6% front-end. JetBrains 2021 found 71% build back-end web apps, 58% front-end web, 32% desktop and 30% mobile. JetBrains 2024 found 58% run code in a browser, 53% on desktop and 30% on mobile.

**Below web, the order is less sure.** Desktop is high in JetBrains (where code runs, which also counts scripts and tools) but low as a job in Stack Overflow (desktop or enterprise apps, 4.3% in 2025). These measure different things. Mobile is steady at about 30% in JetBrains. Data and ML is growing: Octoverse 2025 says nearly half of new AI projects on GitHub are mainly Python. I found no comparable share for CLI tools, libraries, infrastructure or games. Their order below is my judgment, not data.

**Languages.** Octoverse 2025: TypeScript passed Python and JavaScript in August 2025 by monthly contributors. Nearly 80% of new repositories use six languages: Python, JavaScript, TypeScript, Java, C++ and C#.

**The 10 types, most popular first** (confidence in brackets):
1. full-stack-web: full-stack web app (high)
2. backend-api: back-end API or service (high)
3. web-frontend: web front end, single-page app or static site (high)
4. mobile: mobile app (medium)
5. desktop: desktop app or editor extension (medium)
6. data-ml: data, pipeline or ML project (low on rank, rising)
7. devops-infra: infrastructure and deploys (low on rank; part of most company projects)
8. cli-scripts: command-line tool or scripts (low on rank; very common, rarely a job title)
9. library-sdk: library, SDK or package (low on rank)
10. game-dev: game (low on rank; mostly a hobby outside studios)

Three ids are new: `full-stack-web`, `desktop`, `library-sdk`. The other seven reuse ids from `brain/references` and `skills/_lab/project-types.json`.

Left out on purpose:
- `legacy-refactor` is a state any type can be in (old, big, few tests), not a type. Keep it as a flag next to the type.
- `traps` is a lab category, not a project type.
- A monorepo is a repo shape, not a type. Detect types per folder (`apps/*`, `packages/*`).
- Embedded and IoT: JetBrains publishes a separate report on it. I found no share that puts it in the top 10. Uncertain.
- Browser and editor extensions sit inside `desktop`. WordPress and CMS sites sit inside `full-stack-web`.

## How code projects are organised
Two questions decide a layout: what the code is split by, and which way the parts may depend on each other.

| Architecture | What it splits by | Fits when | Wrong when |
|---|---|---|---|
| Layered (n-tier) | Technical layer: UI or routes, services, data | Small team, mostly create-read-update-delete | Every feature change touches every folder |
| MVC, MVVM | UI pattern inside the top layer (Rails, Django, Laravel; Android, SwiftUI, WPF) | The framework already uses it | Business rules sit in controllers or views |
| By feature (vertical slice, modular monolith) | Feature: each one owns its UI, logic, data and tests | The app grows past a few features or one team | A 3-file script |
| Hexagonal, clean, onion (ports and adapters) | Rules in a core with no framework imports; databases and APIs as adapters at the edge | Long-lived company back ends with complex rules or vendors that may change | A small app: it adds layers that only pass data through |
| Microservices | Business capability, each deployed alone | Many teams that must ship on their own schedule, parts that scale alone | One team: Fowler's "microservice premium" costs more than it saves |
| Event-driven | Producers and consumers joined by a queue | Slow work, integrations, retries | Simple request and response |
| Pipeline or DAG | Stage: ingest, clean, features, train, evaluate, serve | Data and ML, ETL, builds | Interactive apps |
| Entity Component System | Data (components) apart from logic (systems) | Games and simulations with many similar objects | Business apps |
| Scene tree, component scripts | Scenes made of nodes or objects with attached scripts (Godot, Unity) | Most games | Code that must run without the engine |
| Plugin (microkernel) | A small core plus extensions | Editors, build servers, tools others extend | A product with no outside authors |
| Command tree | One command per file over a shared core | CLI tools | A one-off script |
| Monorepo | Many apps and packages in one repo (`apps/`, `packages/` or `libs/`) | Several apps share code | One app: it adds build tooling for nothing |

Detection order, strongest first: manifest files (`package.json`, `pyproject.toml`, `go.mod`, `*.csproj`, `project.godot`, `*.tf`), then key dependencies inside them, then folder names, then file extensions. One repo can hold several types: check each folder under `apps/` and `packages/` on its own.

## The ten types

### 1. full-stack-web: Full-stack web app
**What it is.** One codebase that holds the browser UI and the server: pages, server routes, login and the database. Next.js, Nuxt, SvelteKit, Remix, Rails, Django, Laravel, ASP.NET MVC.
**Corporate.** Software-as-a-service products, internal tools, customer portals, shops. The most common developer role in both Stack Overflow surveys.
**Personal.** Side projects and startup ideas, small business sites with accounts.
**Outcomes.** A working product with accounts and saved data, shipped fast by a small team.
**Architectures.**
- Framework MVC (models, views, controllers): the default, fits most products.
- By feature (modular monolith): once there are many features or more than one team.
- Web app and API in one monorepo (`apps/web`, `apps/api`, `packages/db`): when a mobile app or partners also use the API.
- Microservices: only with many teams.
**Breakdown.** By feature (accounts, billing, projects). Each feature crosses UI, server, schema and tests. Shared: login, database, background jobs.
**Small layout.**
```
app/                 routes and pages, app/api/ for server routes
components/
lib/                 db.ts, auth.ts
prisma/schema.prisma
.env.example
package.json
```
**Scaled corporate layout.**
```
apps/web/            UI and server routes
apps/worker/         background jobs
packages/db/         schema, migrations, seed data
packages/ui/         shared components
packages/config/
src/modules/<feature>/{ui,server,db,tests}   (or this, in one app)
e2e/
infra/
```
**Signals.** `next.config.*`, `nuxt.config.*`, `svelte.config.js`, `remix.config.*`; `Gemfile` with `rails` and `config/routes.rb`; `manage.py` with `settings.py`; `artisan` with `composer.json`; `*.csproj` with `Microsoft.AspNetCore` and a `Views/` folder. An ORM schema or migrations (`prisma/`, `migrations/`, `db/migrate/`). `DATABASE_URL` in `.env.example`. UI files and server routes in the same app.
**Goal words.** SaaS, sign up, log in, accounts, users, store, shop, booking, admin panel, subscription, payments. Not "web app" or "MVP": either kind can be one.
**How it differs.** Unlike a web front end, it owns its data and login. Unlike a back-end API, it ships its own UI. If the API must also serve a phone app or partners, split out a `backend-api`. For a quick MVP, stay with the framework's own layout.
**Common mistakes.** Business rules in route handlers or UI components. Database calls from many components. No migrations folder. Server-only code (and secrets) pulled into the browser bundle. Microservices before there are teams.

### 2. backend-api: Back-end API or service
**What it is.** A server with no UI of its own: REST, GraphQL or gRPC API, microservice, worker or webhook handler. Web apps, phone apps or partners call it.
**Corporate.** The core of most company systems: orders, payments, identity, integrations. Java and Spring, C# and .NET, Go, Node, Python.
**Personal.** The API behind a personal app, a bot, a home server.
**Outcomes.** A stable contract others rely on, correct data, uptime, security.
**Architectures.**
- Layered (routes, services, repositories): fits most APIs.
- Hexagonal or clean (Microsoft's ApplicationCore, Infrastructure, Web): complex rules, a long life, vendors that may change.
- Vertical slice (one folder per use case): many independent endpoints.
- Modular monolith first, microservices later (Fowler): when many teams need separate deploys.
- Event-driven workers: slow jobs and integrations.
**Breakdown.** By domain (users, orders). Inside each: handlers, services or use cases, repositories, models. Plus the contract (OpenAPI or proto), migrations, and integration tests against a real database.
**Small layout.**
```
src/
  routes/
  services/
  db/
  app.js             (or main.py)
migrations/
tests/
package.json         (or pyproject.toml, go.mod)
```
**Scaled corporate layout.**
```
src/modules/<domain>/{api,application,domain,infrastructure,tests}
src/shared/{db,auth,config,logging}
api/openapi.yaml     (or proto/)
migrations/
deploy/              Dockerfile, chart or manifests
tests/integration/
# Go:   cmd/<service>/main.go, internal/<domain>/
# .NET: src/App.Web, src/App.Core, src/App.Infrastructure, tests/
```
**Signals.** Server frameworks: `express`, `fastify`, `@nestjs/core`, `koa`, `fastapi`, `flask`, `djangorestframework`, `spring-boot` in `pom.xml` or `build.gradle`, `Microsoft.AspNetCore`, `gin`, `echo`, `chi`. Database drivers or ORMs (`pg`, `prisma`, `sqlalchemy`, `hibernate`, `gorm`). `openapi.yaml`, `*.proto`, `*.graphql`. A `Dockerfile`. No UI files.
**Goal words.** API, endpoint, REST, GraphQL, gRPC, microservice, service, back end, server, webhook, integration, queue, worker.
**How it differs.** No UI; the contract and its versions are the product. Unlike a library, it runs as a process and holds state. One product: modular monolith. Many teams with separate deploys: microservices.
**Common mistakes.** Fat route handlers. Clean-architecture layers on a five-endpoint API, so every call passes through three empty files. Two services sharing one database. No API versions. Secrets in code. Tests that mock the database everywhere. Microservices run by one team.

### 3. web-frontend: Web front end (single-page app or static site)
**What it is.** Code that runs in the browser and talks to an API it does not own: a single-page app, a static site, or the client half of a bigger product.
**Corporate.** Dashboards, admin screens, design systems, the client for a company API, often in a monorepo beside the back end.
**Personal.** Portfolios, landing pages, small browser tools, a front end on a hosted back end.
**Outcomes.** A fast, accessible UI that works in every browser.
**Architectures.**
- Components plus a small state store: small apps.
- By feature (Angular style guide): growing apps.
- Layers inside the front end (UI, state, API client): when several screens share data.
- Monorepo with a shared `ui` package: several apps.
- Micro-frontends: many teams on one page; rarely needed.
**Breakdown.** Routes or pages, then features, then components. Shared UI kit, state, API client, styles. Tests next to the code.
**Small layout.**
```
src/
  components/
  pages/
  api.ts
  main.tsx
public/
index.html
package.json
vite.config.ts
```
**Scaled corporate layout.**
```
src/app/                       routing, providers, shell
src/features/<feature>/        components, hooks, api, store, *.test.tsx
src/shared/{ui,lib,api,config}
src/assets/
e2e/
# or: apps/web, packages/ui, packages/config
```
**Signals.** `react`, `vue`, `svelte`, `@angular/core`, `solid-js` in `package.json` with no server framework and no database driver. `vite.config.*`, `angular.json`, `astro.config.*`. `index.html` at the top or in `public/`. Files `.tsx`, `.jsx`, `.vue`, `.svelte`.
**Goal words.** website, landing page, page, UI, front end, dashboard, form, portfolio, component, responsive, offline, localStorage (no server), React, Vue.
**How it differs.** If it needs its own login, database or server code, it is `full-stack-web`. If the pages rarely change, a static site generator beats a single-page app. If many apps share the UI, move it to a `library-sdk` package.
**Common mistakes.** Folders by file kind (`components/`, `hooks/`, `utils/`) that grow to hundreds of files with no feature lines. API calls scattered through components. Everything in global state. Very large components. Secrets in front-end environment variables, which ship to the browser.

### 4. mobile: Mobile app
**What it is.** An app installed on phones and tablets. Native (Swift and SwiftUI, Kotlin and Jetpack Compose) or cross-platform (React Native with Expo, Flutter, .NET MAUI).
**Corporate.** Customer apps for banks and shops, field-work apps, internal apps; usually a client of the company API, with a store release process.
**Personal.** Utilities, trackers, small social apps. Expo and Flutter let one person ship to both stores.
**Outcomes.** An app in the App Store and Play Store that works offline, feels smooth, and uses the camera, location or notifications.
**Architectures.**
- Android's guide: a UI layer and a data layer, an optional domain layer, one-way data flow, view models.
- MVVM (SwiftUI, Compose).
- Feature modules (Gradle modules, Swift packages): large apps and teams.
- Store-based state (Redux, BLoC) in React Native and Flutter.
**Breakdown.** Screens and navigation, then features, then view models or state, then repositories, then data sources (API, local database). Plus platform settings, assets and release settings.
**Small layout.**
```
app/                 screens (expo-router)
components/
lib/                 api, storage
assets/
app.json
package.json
# Flutter: lib/main.dart, lib/screens/, lib/widgets/, pubspec.yaml
```
**Scaled corporate layout.**
```
app/                           entry, navigation
feature/<name>/                screens, view models
core/data/                     repositories
core/domain/                   use cases (optional)
core/network/  core/database/  core/designsystem/
build-logic/
# Flutter: lib/features/<f>/{presentation,domain,data}, lib/core/
```
**Signals.** `AndroidManifest.xml`; `build.gradle(.kts)` with `com.android.application`; `*.xcodeproj`, `Info.plist`, `Package.swift`; `pubspec.yaml` with `flutter`; `app.json` or `app.config.ts` with `expo`; `react-native` in `package.json`; `ios/` and `android/` folders; files `.kt`, `.swift`, `.dart`.
**Goal words.** app, iPhone, Android, iOS, mobile, phone, tablet, App Store, Play Store, push notifications, offline, Flutter, React Native, Expo.
**How it differs.** Installed, often offline, reviewed by a store, so a fix cannot ship in minutes. Touch, small screens and battery limits, unlike desktop. Cross-platform for reach; native for heavy device features or the best feel.
**Common mistakes.** Network calls inside screens. API models used directly as UI state. One giant module that builds slowly. Secrets in the app bundle. No local data layer, so the app breaks offline.

### 5. desktop: Desktop app or editor extension
**What it is.** An app installed on Windows, macOS or Linux: Electron, Tauri, .NET (WPF, WinUI, MAUI), Qt (C++ or PySide), AppKit, JavaFX. Also extensions that run inside a host app, such as VS Code or a browser.
**Corporate.** Line-of-business tools, trading and CAD tools, IDEs, internal admin tools; Electron when one team ships to every system.
**Personal.** Utilities, creative tools, editor extensions.
**Outcomes.** Runs offline on the user's machine, opens and saves files, uses the tray and shortcuts, installs and updates itself.
**Architectures.**
- Electron's process model: a main process for windows, files and the system; a preload script as a narrow bridge; a renderer for the UI.
- MVVM: WPF, WinUI, MAUI.
- Plugin core: editors and tools others extend.
- One core, several hosts: logic in a package with no UI, used by a desktop shell and an editor extension. This repo is built that way (`core/`, `app/`, `vscode/`).
**Breakdown.** Core logic with no UI, then host shells, then UI views, then system parts (files, menus, updates), then packaging and installers.
**Small layout.**
```
main.js
preload.js
renderer/
  index.html
  app.js
  styles.css
package.json
# VS Code extension: src/extension.ts, package.json ("contributes"), media/
```
**Scaled corporate layout.**
```
src/main/            windows, IPC handlers, menus, updater
src/preload/
src/renderer/        features/, shared/
src/shared/          IPC contract, types
packages/core/       logic with no UI, tested alone
build/               icons, installer settings
tests/{unit,e2e}/
# .NET: App.sln, src/App (views, view models), src/App.Core, tests/
```
**Signals.** `electron`, `electron-builder` or `@electron-forge` in `package.json`; `src-tauri/tauri.conf.json`; `*.csproj` with `UseWPF` or `UseWinUI`, `*.xaml`; `CMakeLists.txt` with Qt, `*.ui`, `*.pro`; `PySide6` or `PyQt` in requirements; `package.json` with `engines.vscode` and `contributes`; `manifest.json` with `manifest_version` (browser extension); installer files (`*.iss`, `*.wxs`, `electron-builder.yml`).
**Goal words.** desktop app, Windows app, Mac app, installer, exe, offline tool, tray, editor, plugin, extension, VS Code extension, Electron.
**How it differs.** Full file and system access, installers and updates, unlike web. Keyboard, mouse and big screens, unlike mobile. An extension lives by its host's API and release cycle.
**Common mistakes.** Logic inside UI code, so it cannot be tested without a window. Node turned on in the renderer, or all of `ipcRenderer` exposed (Electron's docs warn against it). No single file that lists the IPC messages. No update path. A main file thousands of lines long. Paths written for one system only.

### 6. data-ml: Data, pipeline or ML project
**What it is.** Notebooks, data pipelines, analytics, and model training and serving. Mostly Python; also SQL (dbt), R and Spark.
**Corporate.** Reporting pipelines, warehouses, forecasts, models and AI features in production.
**Personal.** Analysis of a dataset, learning ML, small AI apps.
**Outcomes.** An answer (analysis or report), a dataset that stays correct (pipeline), or a model that can be rebuilt the same way and served.
**Architectures.**
- Notebook first: one-off analysis; weak for anything that runs again.
- Pipeline or DAG of stages (Airflow, Dagster, Prefect, dbt): anything that runs on a schedule.
- Cookiecutter Data Science layout: raw data never edited, numbered notebooks, reusable code in `src/`.
- Training, tracking and serving kept apart (see our MLflow reference note).
**Breakdown.** By stage: ingest, clean, features, train, evaluate, serve. Data folders by state: raw, interim, processed. Plus experiments, model files and reports.
**Small layout.**
```
data/raw/            never edited
notebooks/1.0-explore.ipynb
src/clean.py
src/train.py
requirements.txt
```
**Scaled corporate layout.**
```
data/{raw,interim,processed,external}/   often outside git
notebooks/{exploratory,reports}/
src/<pkg>/{data,features,models,evaluation}/
pipelines/           DAGs, or dbt models/
configs/
models/              artifacts or a registry
serving/             the API that serves the model
tests/
```
**Signals.** `*.ipynb`; `pandas`, `numpy`, `polars`, `scikit-learn`, `torch`, `tensorflow`, `jax`, `pyspark`, `transformers` in `requirements.txt`, `pyproject.toml` or `environment.yml`; `dbt_project.yml`; `dags/`; `mlflow`; `dvc.yaml` or `.dvc`; a `data/` folder; `*.parquet`, `*.csv`; a `models/` folder.
**Goal words.** analyse, data, dataset, predict, model, train, machine learning, AI, LLM, classify, forecast, ETL, pipeline, clean data, notebook, report, metrics.
**How it differs.** Success is a number on data (accuracy, freshness), not a reply to a request. Code is a chain of stages. Data, not code, is the big changing thing. A one-off answer can stay in notebooks; a weekly job needs a pipeline and tests; a model that serves users needs a `backend-api` beside it.
**Common mistakes.** All logic in notebooks with hidden state. Raw data edited in place. No fixed random seeds or recorded data version. Data and model files in git. Training and serving code copied twice. No held-out test set. Paths that only work on one machine.

### 7. devops-infra: Infrastructure and deploys
**What it is.** Code that builds, deploys and runs other code: infrastructure as code (Terraform or OpenTofu, Pulumi, CloudFormation, Bicep), CI pipelines, containers, Kubernetes manifests and Helm charts, Ansible, monitoring.
**Corporate.** Platform teams, one cloud setup per environment, audits. Nearly every company project has some.
**Personal.** Home servers, self-hosting with Docker Compose, a deploy pipeline for a side project.
**Outcomes.** The same environment every time, safe deploys and rollbacks, secrets kept out of code, cost and uptime under control.
**Architectures.**
- HashiCorp's standard module: `main.tf`, `variables.tf`, `outputs.tf`, with `modules/` and `examples/`.
- One folder per environment calling shared modules.
- Layered stacks (network, then cluster, then apps), each with its own state.
- GitOps: the wanted state lives in git and a controller applies it.
- Pipelines as code.
**Breakdown.** By environment and by layer (network, compute, data, apps). Modules, pipelines, secrets in a vault, policies.
**Small layout.**
```
docker-compose.yml
.github/workflows/deploy.yml
infra/main.tf
infra/variables.tf
infra/outputs.tf
```
**Scaled corporate layout.**
```
modules/<name>/{main.tf,variables.tf,outputs.tf,README.md}
envs/{dev,staging,prod}/       backend settings, tfvars
charts/<app>/  or k8s/base + k8s/overlays/
.github/workflows/  or pipelines/
policies/
docs/runbooks/
```
**Signals.** `*.tf`, `*.tfvars`, `.terraform.lock.hcl`; `Pulumi.yaml`; `*.bicep`; CloudFormation templates; `Dockerfile`, `docker-compose.yml`; YAML with `apiVersion` and `kind`; `Chart.yaml`, `kustomization.yaml`; Ansible playbooks and inventory; `.github/workflows/*.yml`, `.gitlab-ci.yml`, `Jenkinsfile`. Little or no app code.
**Goal words.** deploy, CI, CD, pipeline, infrastructure, cloud, AWS, Azure, GCP, Kubernetes, Docker, Terraform, hosting, self-host, monitoring, staging, rollback.
**How it differs.** The outcome is a running environment, not a feature. Mistakes destroy things, so plan before apply. It often lives in an `infra/` folder inside another project rather than in a repo of its own.
**Common mistakes.** One state file for every environment. Environment folders copied instead of shared modules. Secrets in `tfvars` or YAML. Changes made by hand in the cloud console. No plan review in CI. One huge pipeline file.

### 8. cli-scripts: Command-line tool or scripts
**What it is.** A program run in a terminal. Either a tool with commands and flags (Go with cobra, Python with click or typer, Node with commander or yargs, Rust with clap) or automation scripts (Bash, PowerShell, Python) run by hand, on a schedule or in CI.
**Corporate.** Developer tools, release and migration scripts, glue between systems.
**Personal.** Often a first project, and daily automation. No survey gives a share for it.
**Outcomes.** A repeated job done in one command, clear exit codes, output other tools can read (`--json`), easy install.
**Architectures.**
- A single script: under a few hundred lines.
- Command tree (one file per command over a shared core): Go's `cmd/` and `internal/`.
- Core library plus a thin CLI: the logic can be tested without the terminal.
**Breakdown.** Commands, then argument parsing, then core logic, then input and output (files, network), then output format. Plus settings and tests per command.
**Small layout.**
```
backup.sh            (or tool.py)
README.md
```
**Scaled corporate layout.**
```
cmd/<tool>/main.go
internal/commands/<command>.go
internal/<logic>/
testdata/
# Python: pyproject.toml ([project.scripts]), src/<tool>/{cli.py,core/}, tests/
# Node:   bin/<tool>.js, src/commands/, package.json ("bin")
```
**Signals.** `"bin"` in `package.json`; `[project.scripts]` or `console_scripts` in `pyproject.toml`; `go.mod` with `cmd/` and `cobra` or `urfave/cli`; `clap` in `Cargo.toml`; `*.sh`, `*.ps1`, `*.bat` at the top; shebang lines; `argparse`, `click`, `typer`, `commander`, `yargs` imports. No UI and no server.
**Goal words.** script, automate, command, CLI, terminal, cron, schedule, batch, tool, convert files, backup, rename, scrape.
**How it differs.** It has an entry point and a user, unlike a library. It runs and exits, unlike a back end. If others will import it, split it into a library plus a thin CLI. If it runs in production on a schedule, it needs what `devops-infra` gives: logs, retries, alerts.
**Common mistakes.** One script of thousands of lines. Logic inside the argument parsing, so it cannot be tested. Errors swallowed and exit code 0 on failure. Deletes without a `--dry-run`. Paths and secrets written into the script.

### 9. library-sdk: Library, SDK or package
**What it is.** Code made for other code to import: an npm, PyPI, crates, Maven or NuGet package, a framework, an SDK for an API, a UI component kit.
**Corporate.** Shared internal packages, client SDKs for the company API, design systems, open-source libraries a company backs.
**Personal.** Open-source packages, reusable helpers.
**Outcomes.** A stable public API that others build on, semantic versions, docs and examples.
**Architectures.**
- A small public surface over internal modules (Go `internal/`, Python `_private` modules, `exports` in `package.json`).
- Python's src layout, so tests run against the installed package (Python Packaging User Guide).
- Core plus adapters or plugins.
- A monorepo of packages for a family of libraries.
- An SDK generated from an OpenAPI or proto file.
**Breakdown.** Public API, then internal modules, then tests (including type tests), then docs and examples, then build and release (versions, changelog).
**Small layout.**
```
src/<pkg>/__init__.py   (or src/index.ts)
tests/
README.md
LICENSE
CHANGELOG.md
pyproject.toml          (or package.json)
```
**Scaled corporate layout.**
```
packages/<pkg-a>/{src,test,package.json}
packages/<pkg-b>/
docs/
examples/
benchmarks/
.changeset/             (or another release setup)
```
**Signals.** `main`, `exports` or `types` in `package.json` with no app entry; `pyproject.toml` with a build system and no app framework; `*.gemspec`, `*.nuspec`; `[lib]` in `Cargo.toml`; `go.mod` with no `cmd/` or `main` package; `docs/`, `examples/`, `CHANGELOG.md`; a publish workflow.
**Goal words.** library, package, SDK, module, reusable, publish, npm package, pip package, framework, component library, wrapper, client for an API.
**How it differs.** No UI and no process of its own. Success is other people's code still working after an update. If only one company's apps share it, an internal package in a monorepo may be enough.
**Common mistakes.** Internals exposed as public API, so they can never change. Flat layout, so tests pass on the source but fail on the installed package. No changelog or version rules. Heavy dependencies forced on users. App-specific code inside the library.

### 10. game-dev: Game
**What it is.** A real-time interactive program built on an engine (Unity with C#, Unreal with C++ or Blueprints, Godot with GDScript or C#) or a framework (Pygame, Phaser, LÖVE, MonoGame, Bevy).
**Corporate.** Studios, live-service games, simulations and training.
**Personal.** A very common hobby and learning project; game jams.
**Outcomes.** Fun, a steady frame rate, a way to add content, builds for each target platform.
**Architectures.**
- Scene tree of nodes (Godot): self-contained scenes that talk through signals.
- Objects with component scripts (Unity MonoBehaviour).
- Entity Component System (Unity Entities, Bevy): many similar objects and tight performance.
- State machines for the player and enemies.
- A small set of global singletons or an event bus (Godot autoloads) for shared state.
**Breakdown.** Scenes or levels, then actors, then scripts or components, then systems (input, physics, AI, audio, UI), then assets and data (items, levels).
**Small layout.**
```
project.godot
scenes/player.tscn
scenes/level_1.tscn
scripts/player.gd
assets/
```
**Scaled corporate layout.**
```
# Godot, by feature:
features/player/{player.tscn,player.gd,sprites/}
features/enemies/
ui/
autoload/
resources/           game data
addons/
tests/
# Unity:
Assets/_Project/{Scripts/{Runtime,Editor},Prefabs,Scenes,ScriptableObjects,Art,Audio}
Packages/
ProjectSettings/     one .asmdef per area
```
**Signals.** `project.godot`, `*.tscn`, `*.gd`; `Assets/`, `ProjectSettings/`, `*.unity`, `*.prefab`, `*.meta`, `*.asmdef`; `*.uproject`, `Source/`, `Content/`; `pygame`, `phaser`, `love`, `bevy` dependencies; large binary assets and Git LFS rules in `.gitattributes`.
**Goal words.** game, player, level, enemy, jump, score, sprite, gameplay, physics, multiplayer, 2D, 3D, Unity, Godot, Unreal.
**How it differs.** A real-time loop with a frame budget. Checked by playing more than by unit tests (see our Pixelorama note). Assets and scenes outweigh code, and the engine sets the structure more than in any other type.
**Common mistakes.** One "GameManager" that does everything. Scenes that reach up the tree for other nodes (Godot's docs advise self-contained scenes). Folders by file kind at scale (all scripts here, all sprites there) instead of by feature. Binaries in git without LFS. Movement tied to frame rate. Engine files edited outside the editor.

## When goal and code do not match
For the organizer and implementer steps. These are the mismatches I expect most often, with the layout to suggest. Each suggestion is that type's scaled layout above.

| Goal words say | Code shows | Suggest |
|---|---|---|
| accounts, log in, store data | a front end only | `full-stack-web` layout, or a `backend-api` beside the front end |
| a phone app or partners will use it | API routes inside a full-stack app | split out `backend-api` in a monorepo (`apps/web`, `apps/api`, `packages/db`) |
| publish, reusable, others import it | an app with no exports | `library-sdk` with a thin CLI or app on top |
| runs every week, production | notebooks only | the `data-ml` pipeline layout |
| many features, a growing team | folders by file kind | by-feature folders for that type |
| small, one person | clean architecture or microservices | the type's small layout; add layers when they earn their place |
| any type | old, big, few tests | keep the type; set the `legacy-refactor` flag; add tests before moving files |

## Against
- Surveys are self-selected. Stack Overflow and JetBrains users lean toward professional web and back-end developers. Hobby games, scripts and personal projects are likely under-counted.
- The surveys measure different things: a job title (Stack Overflow), where code runs (JetBrains 2024), and what people build (JetBrains 2021). They do not add up to one ranking.
- Each number here comes from a search summary, not the page. The 2025 Stack Overflow figures appeared in more than one summary but could still be misread.
- Ranks 6 to 10 are judgment. I found no data that orders data and ML, infrastructure, CLI tools, libraries and games against each other.
- "Corporate layout" is a set of conventions, not one standard. Nx and Turborepo say their folder names are choices. golang-standards/project-layout says it is not official. Microsoft's take on clean architecture is disputed in an issue on its own docs repo.
- Detection by signals will mislabel some repos: a monorepo holds several types, and a Python repo can be a library, a CLI, a back end or a data project depending on its entry points. Test detection on real repos before trusting it.
- Model training data (mine) leans toward popular open-source projects, which may differ from how closed company code is organised.

## Decision
Proposed, waiting for matt:
- Use these 10 ids as the project-mapping type list. Reuse the 7 existing ids; add `full-stack-web`, `desktop` and `library-sdk`.
- Keep `legacy-refactor` as a flag on top of a type, not a type. Keep `traps` as a lab category only.
- Detect by manifest first, then dependencies, then folders, then extensions; detect per folder in a monorepo.
- Suggest a layout only when goal words and signals point to different types, or when the size of the project and the layout do not match. Advice only: never move files without the owner.
- Before a reference note uses a new id, add it to `skills/_lab/project-types.json`: `test/brain.test.js` fails on an unknown type.

What would change our mind: detection tests on real repos that mislabel more than a few; matt's own projects falling mostly outside these 10; the next surveys showing a type outside this list (for example embedded) in the top 10.
