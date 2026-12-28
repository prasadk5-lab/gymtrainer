# Gymtrainer

Trainer portfolios, search by area, live trial requests, and client attendance, progress and fees.

- `public/` is the website (plain HTML, CSS, JavaScript; no build step)
- `supabase/schema.sql` creates the database and its security rules
- `wrangler.jsonc` is the Cloudflare setting

## Setup, in order

### 1. Supabase (database)
1. Sign up at supabase.com and create a project. Pick the Mumbai region and save the database password privately.
2. Open **SQL Editor**, paste all of `supabase/schema.sql`, and press **Run**. It should finish without errors.
3. Note the **Project URL** and the **publishable key** (starts `sb_publishable_`).

### 2. Put those two values in `public/config.js`
Never put the secret or service_role key anywhere in this repository.

### 3. GitHub
Upload all files and folders of this project to your repository (**Add file > Upload files**, drag them in, **Commit**). `wrangler.jsonc` must be at the top level.

### 4. Cloudflare (hosting)
1. Sign up at cloudflare.com.
2. **Workers & Pages > Create > Import a repository**, connect GitHub and choose `gymtrainer`.
3. Keep the project name `gymtrainer`, leave the build command empty, and deploy.
4. Copy the address you get, such as `https://gymtrainer.yourname.workers.dev`.

### 5. Google sign-in
1. In Google Cloud Console create a project, set up the consent screen, then create an **OAuth client ID** of type **Web application**.
2. Under **Authorized redirect URIs** add the callback URL shown in Supabase under **Authentication > Sign In / Providers > Google**.
3. Paste the Google client ID and secret into that Supabase screen and enable it.
4. In Supabase **Authentication > URL Configuration**, set **Site URL** to your Cloudflare address and add it to **Redirect URLs**.
5. Publish the Google consent screen so people other than test users can sign in.

### 6. Make yourself admin
Sign in once on your website, then run in the SQL Editor (with your own email):

    insert into public.admins select id from auth.users where email = 'you@example.com';

Refresh the website; an **Admin** button appears.

## Test before sharing
1. Create a trainer profile, then approve it in Admin.
2. Open the profile link in a private window and send a trial request.
3. It should appear on the dashboard without refreshing.
4. Sign in with a second Google account and check you cannot see the first trainer's clients.

## Before real users
- Edit `public/privacy.html` and get it checked.
- Free Supabase projects pause after a week without activity and have no automatic backups; move to a paid plan once trainers depend on it.
- The request form has a basic spam limit only. Add a CAPTCHA if you see spam.

## Not built yet
Online payments, gym owner accounts, automatic reminders, reviews, certificate and before/after photo uploads, map search, certificate verification.
