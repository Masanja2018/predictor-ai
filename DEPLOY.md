# PREDICTOR AI — Free Production Deployment Guide

## 1. Architecture Summary
- **Frontend**: React 19 + TypeScript + Tailwind CSS v4 (built into static files under `dist/` via Vite)
- **Backend**: Express 4 (`server.ts`) serving both `/api/*` endpoints and the built SPA in production (`NODE_ENV=production`)
- **Database**: Server-side SQLite (`node:sqlite`, WAL mode) stored at `$DATA_DIR/predictor.db` (or `$PREDICTOR_DB_PATH`, defaulting to `./data/predictor.db`)
- **Required Runtime**: **Node.js `>= 22.18.0`** (provides built-in `node:sqlite` and native `.ts` execution via `node server.ts`)
- **Frontend Secrets**: None. All API keys and database operations stay server-side; external sports feeds used by the app are unauthenticated/free public endpoints.

---

## 2. Hosting Compatibility & Recommended Free Option

### Do NOT Deploy SQLite to Ephemeral / Serverless Free Tiers
- **Vercel / Netlify / GitHub Pages**: Static/serverless only — cannot run a persistent Express + SQLite process.
- **Render Free Web Service / Cloud Run (without mounted disk) / Hugging Face Free Spaces**: Use **ephemeral container disks**. Every sleep/spin-down, crash, or redeploy wipes `./data/predictor.db` and erases imported data, prediction history, and evaluations.

### Best Genuinely Free Option With Persistent Disk: Oracle Cloud Infrastructure (OCI) Always Free VM
- **Cost**: **$0/month permanent Always Free** (no subscription charges unless you manually upgrade).
- **Persistent Disk**: Includes up to **200 GB Always Free Block Volume** storage so SQLite (`predictor.db`) survives container rebuilds, app updates, and server reboots.
- **Compute**: Up to 4 Arm Ampere OCPUs / 24 GB RAM (or 2 AMD Micro VMs) running Ubuntu + Docker + `compose.yaml`.

*(Alternative zero-cloud option directly on Android: run PREDICTOR AI locally inside **Termux** on your phone using Node 22+, keeping all SQLite data on your phone's internal storage.)*

---

## 3. Step-by-Step Deployment From Android (Beginner-Friendly)

### Before You Deploy: Save Your Existing Data
1. Open **PREDICTOR AI** in Android Chrome.
2. Go to **Data & Import** → **Manual Backup & Restore System**.
3. Tap **Export JSON Backup** (or **Export SQLite (.db)**) to save a copy to your phone's **Downloads** folder.

### Option A: Deploy to Oracle Cloud Always Free (Accessible Anywhere, Persistent Disk)
1. **Create a Free Account (Android Browser)**:
   - Open `https://cloud.oracle.com/` in Android Chrome and sign up for the **Free Tier** (*Always Free*).
   - Note: Oracle asks for a payment card for identity verification only; Always Free resources stay **$0/month**.
2. **Create an Always Free Ubuntu VM**:
   - In the Oracle Cloud menu, open **Compute → Instances → Create Instance**.
   - Choose an **Always Free-eligible** image (**Ubuntu 24.04**) and **Always Free** shape (**VM.Standard.A1.Flex** with 1–2 OCPU, 6–12 GB RAM, or **VM.Standard.E2.1.Micro**).
   - Tap **Save Private Key** (downloads an `.key` SSH file to your Android Downloads folder).
   - In **Networking**, check **Assign a public IPv4 address**.
   - Tap **Create** and wait ~2 minutes until status shows **Running**, then copy the **Public IP Address**.
3. **Open Port 3000 (or 80/443) in Oracle Firewall**:
   - Tap your instance's **Subnet → Default Security List → Add Ingress Rules**:
     - Source CIDR: `0.0.0.0/0`
     - IP Protocol: `TCP`
     - Destination Port Range: `3000`
4. **Connect From Android Using Termux (Free on F-Droid / Play Store)**:
   - Install **Termux**, open it, and run:
     ```bash
     pkg update && pkg install -y openssh git
     ssh -i ~/storage/downloads/ssh-key-*.key ubuntu@YOUR_PUBLIC_IP
     ```
     *(Run `termux-setup-storage` first if prompted for Downloads access.)*
5. **Install Docker & Start PREDICTOR AI With Persistent Volume**:
   - On the Oracle Ubuntu VM, run:
     ```bash
     curl -fsSL https://get.docker.com | sh
     sudo usermod -aG docker $USER
     newgrp docker
     git clone YOUR_GITHUB_REPO_URL predictor-ai
     cd predictor-ai
     docker compose up -d --build
     ```
   - Open `http://YOUR_PUBLIC_IP:3000` on your Android browser.
6. **Restore Your Existing Data**:
   - Open **Data & Import → Validate & Restore Backup**.
   - Select your `.json` or `.db` file from Downloads and tap **Restore (Safe Merge)**.

*(Tip: For HTTPS with a free custom domain or subdomain, add Caddy or Cloudflare Tunnel pointing to `localhost:3000` on the VM.)*

---

## 4. Limitations of the Free Hosting Option
- **Oracle Card & Capacity Limits**: Oracle's anti-abuse check sometimes declines prepaid/virtual cards during signup, and Always Free Arm (`A1.Flex`) instances can show temporary "Out of host capacity" errors in busy regions (switching home region/availability domain or using `E2.1.Micro` resolves this).
- **Single-Instance SQLite**: SQLite uses a local file lock inside the `predictor_data` Docker volume, so run **1 container instance** (never horizontal multi-replica scaling on the same `.db` file).
- **HTTP vs HTTPS**: Opening `http://YOUR_PUBLIC_IP:3000` works immediately, while installing an HTTPS reverse proxy (e.g., Caddy + free DuckDNS domain) is recommended for encrypted mobile traffic.
- **Manual Backups**: No automatic remote cloud backup is enabled; continue exporting periodic `.json` or `.db` backups before major updates.
