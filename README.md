# LFE Anonymous Chat — how to make it public (free)

This is a ready-to-deploy website. No sign-up, no login. Everyone gets an
automatic anonymous name (like "Silent Padma 42") and can chat in their
venue room or in the Main Chat with all venues.

You need two free accounts: **GitHub** and **Render**. Total time: about
10 minutes. No coding needed — just follow the steps.

---

## Step 1 — Put the files on GitHub

1. Go to **github.com** and create a free account (or log in).
2. Click the **+** button (top right) → **New repository**.
3. Repository name: `lfe-anonymous-chat`. Keep it **Public**. Click
   **Create repository**.
4. On the next page, click **uploading an existing file**.
5. Unzip `lfe-anonymous-chat-public.zip` on your computer/phone, then drag
   these files into the upload box:
   - `server.js`
   - `package.json`
   - `render.yaml`
   - `README.md`
6. Click **Commit changes**.

## Step 2 — Deploy on Render (free)

1. Go to **render.com** and sign up with your **GitHub account**
   (click "GitHub" on the sign-up page — easiest).
2. Click **New +** (top right) → **Web Service**.
3. Find `lfe-anonymous-chat` in the list and click **Connect**.
4. Render reads the `render.yaml` file automatically. Check:
   - **Runtime:** Node
   - **Start Command:** `node server.js`
   - **Instance Type / Plan:** **Free**
5. Click **Create Web Service** (or **Deploy**).
6. Wait 2–3 minutes. When it says **Live**, your public link is at the top,
   like: `https://lfe-anonymous-chat.onrender.com`
7. Share that link with everyone. Done!

## Good to know about the free plan

- **It sleeps:** Render's free plan puts the site to sleep after about
  15 minutes with no visitors. The first person to open it after that waits
  ~30–60 seconds while it wakes up. After that it is fast.
- **Messages are temporary:** chat history is kept in memory (last 300
  messages per room) and clears when the server restarts/sleeps. This is
  fine for a field-experience chat, and it also protects privacy.
- **Updating:** if you change a file on GitHub, Render redeploys
  automatically.

## Alternative (also free)

**Railway** (railway.app) or **Fly.io** can run the same files: connect the
GitHub repo, set start command `node server.js`. Render is recommended
because its free tier needs no credit card.

## Run it on your own computer (optional test)

1. Install Node.js from nodejs.org.
2. In the unzipped folder, run: `node server.js`
3. Open http://localhost:3000 in your browser.

## Safety built in

- No accounts, no real names — automatic anonymous nicknames, with a
  "New identity" button.
- Messages containing Bangladeshi phone numbers or email addresses are
  blocked automatically.
- Basic rate limiting stops spam flooding.
