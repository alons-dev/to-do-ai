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

## Use it

Open your TODO-AI address and **sign in with GitHub**. That's it: create a project and start adding tasks.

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

## Set up your own

You need a free [Cloudflare](https://dash.cloudflare.com/sign-up) account and a [GitHub](https://github.com) account. It takes about ten minutes.

1. **Get the code.** Fork this repo, then in [`wrangler.jsonc`](wrangler.jsonc) set `ALLOWED_LOGIN` to your GitHub username and delete the two `id` lines (`database_id` and the KV `id`).
2. **Publish it.**
   ```bash
   npm install
   npx wrangler login
   npm run deploy
   ```
   At the end you get your address, like `https://todo-ai.<you>.workers.dev`.
3. **Turn on GitHub sign-in.** Create a [GitHub OAuth App](https://github.com/settings/applications/new) with that address as the homepage and `<your address>/auth/callback` as the callback URL. Then save its keys:
   ```bash
   npx wrangler secret put GITHUB_CLIENT_ID
   npx wrangler secret put GITHUB_CLIENT_SECRET
   ```
4. **Open your address**, sign in, and install it on your devices.

Want every push to deploy itself, or to import an old Markdown to-do list? See the [full setup guide](docs/DEPLOY.md).

## For developers

How it's built (one Cloudflare Worker with D1, KV and a remote MCP server with OAuth), how to run it locally and how to test it: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © [alons-dev](https://github.com/alons-dev)
