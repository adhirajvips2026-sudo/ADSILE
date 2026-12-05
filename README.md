# ADSILE

A lightweight Node.js web app serving a passcode-protected `hello.html` page verified against `CODE` in `.env.local`.

## Setup

1. Copy `.env.example` to `.env.local`:
   ```bash
   cp .env.example .env.local
   ```
2. Edit `.env.local` and set your access code:
   ```env
   CODE=XXXXXX
   PORT=3000
   ```
3. Start the server:
   ```bash
   node server.js
   ```
   On Windows you can also double-click `start.bat`.
4. Open [http://localhost:3000](http://localhost:3000) and enter your `CODE` to unlock `/hello`.
