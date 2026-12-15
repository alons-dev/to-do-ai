<div align="center">

<img src="docs/images/icon.png" alt="TODO-AI icon" width="112" height="112">

# TODO-AI

**A simple, collaborative to-do board that Claude can work on with you.**

Projects, categories, statuses, priorities and comments, like a lightweight Jira.
Connect it to Claude over MCP and Claude picks up your pending tasks, moves them across the board,
reports back in the comments and even suggests new tasks and ideas.

[![CI](https://github.com/alons-dev/to-do-ai/actions/workflows/ci.yml/badge.svg)](https://github.com/alons-dev/to-do-ai/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

<img src="docs/images/board-light.png" alt="A project board with Backend and Frontend categories, tasks with priority and complexity, and a comment from Claude on a task in progress" width="640">

</div>

## Why

I wanted one place for my to-dos that I could also hand to an AI agent. Not a chat log, not a pile of Markdown files: a real board with statuses that both of us read and update. Add a task from your phone on the bus, then tell Claude *"work through the pending tasks in my shop project"* and watch them move to **In progress** and **Done**, each with a comment saying what was done and where the PR is.

## What you can do

- **Keep your to-dos by project**, split into categories, each task with a status (Idea → To do → In progress → Done), a priority and comments.
- **Hand them to Claude.** Claude marks each task **In progress**, does it, moves it to **Done** and leaves a comment with what it did.
- **Get ideas.** Claude can add new tasks it finds along the way, or suggest ideas for you to approve later.
- **Share a project** with friends using their GitHub account. Everyone sees changes live, and each person can connect their own Claude.
- **Use it anywhere:** in the browser, installed on your computer or on your phone, in light or dark mode.
- **Free.** It runs on Cloudflare's free plan, under your own account.

<p align="center">
  <img src="docs/images/review.png" alt="A task Claude finished, with a comment linking the branch and pull request" width="460">
  &nbsp;
  <img src="docs/images/mobile.png" alt="The board on a phone" width="140">
</p>

## Get your own TODO-AI

[![Deploy my own TODOAI](https://img.shields.io/badge/Deploy_my_own-TODOAI-7a30fc?style=for-the-badge)](https://deploy.workers.cloudflare.com/?url=https://github.com/alons-dev/to-do-ai)

Everyone runs their own copy, with their own free Cloudflare and GitHub accounts. Nobody else can see or touch your tasks, and your copy never touches anyone else's.

The button does it all for you:

- It copies this repository to your GitHub account, like an automatic fork. The original repository stays untouched.
- It publishes that copy on your Cloudflare account, with its own database and its own web address.
- The first time you open it, one click creates your "Sign in with GitHub", on your account.

Step by step:

1. Click **Deploy my own TODOAI**. Sign in to Cloudflare (or create a free account) and connect your GitHub account when asked.
2. When it asks for **OWNER_LOGIN**, type your GitHub username. Then confirm the deploy and wait a minute or two.
3. Open the address it gives you (something like `https://todo-ai.<you>.workers.dev`). Click **Create GitHub sign-in**, then **Create GitHub App** on GitHub.
4. Sign in. Done: it's yours, and you can install it on your devices.

Prefer to do it by hand? Fork the repo and follow the [manual setup guide](docs/DEPLOY.md).

## Use it

Open your TODO-AI address and **sign in with GitHub**. Create a project and start adding tasks.

**Install it as an app** (optional, it works the same in the browser):

| Where | How |
| --- | --- |
| Computer (Chrome or Edge) | Click the install icon at the right end of the address bar, or menu › *Install TODO-AI*. |
| Mac (Safari) | *File › Add to Dock*. |
| Android | Chrome menu ⋮ › *Install app* (or *Add to Home screen*). |
| iPhone / iPad | Safari *Share* button › *Add to Home Screen*. |

## Connect Claude

In TODO-AI, click **Connect Claude** (top right) to copy your connector address. Then:

- **Claude app (web, desktop or mobile):** *Settings › Connectors › Add custom connector*, paste the address and click *Connect*. Approve in TODO-AI and you're done. It also shows up on your phone.
- **Claude Code:** run the command shown in that same window, then `/mcp` to sign in.

Now just ask:

> *"What's pending in Web shop? Start with the most urgent one."*
>
> *"Work through the to-do tasks in my shop project and open a PR for each."*
>
> *"I'm planning a trip to Japan: add the tasks I'll need to my Trip to Japan project."*
>
> *"Look at the repo and suggest some ideas for the TODO-AI project."*

Claude follows a few simple rules: it only works on tasks marked **To do**, never archives anything (you review the **Done** ones), and asks in a comment when it needs something from you.

You can also see TODO-AI's tools and their quality score on Glama:

[![TODO-AI MCP server](https://glama.ai/mcp/servers/alons-dev/to-do-ai/badges/score.svg)](https://glama.ai/mcp/servers/alons-dev/to-do-ai)

## For developers

How it's built (one Cloudflare Worker with D1, KV and a remote MCP server with OAuth), how to run it locally and how to test it: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © [alons-dev](https://github.com/alons-dev)
