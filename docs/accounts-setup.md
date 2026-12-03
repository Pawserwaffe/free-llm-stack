# Setting up accounts (Supabase)

Accounts let people sign in with GitHub, Google or email and sync their chats, preferences, shared-context handoffs and AI Judge results between PCs. Everything is encrypted on the user's PC with a sync passphrase before upload, so the server only holds data it can't read. API keys are never synced.

The app needs a Supabase project for this. The free tier is enough. You set it up once; releases then ship its URL and public anon key.

## 1. Create the project

1. Sign in at [supabase.com](https://supabase.com) and create a new project. Pick a region near your users and save the database password somewhere safe.
2. Open **SQL Editor**, paste the contents of [`app/supabase/schema.sql`](../app/supabase/schema.sql) and run it.
3. Open **Project Settings → API** and copy the **Project URL** and the **anon public** key.

## 2. Allow the app's sign-in redirect

**Authentication → URL Configuration → Redirect URLs**: add

```
http://127.0.0.1:53682/callback
```

The app listens on that address for a moment during sign-in, then stops.

## 3. GitHub sign-in

1. On GitHub: **Settings → Developer settings → OAuth Apps → New OAuth App**.
   - Homepage URL: `https://pawserwaffe.github.io/free-llm-stack/`
   - Authorization callback URL: `https://<your-project>.supabase.co/auth/v1/callback`
2. Copy the Client ID and generate a client secret.
3. In Supabase: **Authentication → Sign In / Providers → GitHub**: turn it on and paste both.

## 4. Google sign-in

1. In [Google Cloud Console](https://console.cloud.google.com): create a project, then **APIs & Services → OAuth consent screen**. Choose External, fill in the app name and support email, and add the scopes `email`, `profile` and `openid`. Publish it.
2. **Credentials → Create credentials → OAuth client ID → Web application**.
   - Authorized redirect URI: `https://<your-project>.supabase.co/auth/v1/callback`
3. In Supabase: **Authentication → Sign In / Providers → Google**: turn it on and paste the Client ID and secret.

## 5. Email sign-in with a code

1. **Authentication → Sign In / Providers → Email**: make sure it's on.
2. **Authentication → Emails → Magic Link** template: include the code so users can type it into the app, for example:

   ```html
   <h2>Your Free LLM Stack sign-in code</h2>
   <p>Enter this code in the app: <strong>{{ .Token }}</strong></p>
   ```

   Do the same in the **Confirm signup** template.
3. Supabase's built-in email sender is rate-limited to a few emails an hour. For real use, add your own SMTP under **Project Settings → Authentication → SMTP**.

## 6. Put the project in the app

Edit [`app/sync.config.json`](../app/sync.config.json):

```json
{
  "supabaseUrl": "https://<your-project>.supabase.co",
  "supabaseAnonKey": "<anon public key>"
}
```

The anon key is meant to be public: row-level security in `schema.sql` keeps every user to their own rows. Never put the `service_role` key in the app.

Anyone can also point their copy of the app at their own project under **Account → Use your own Supabase project**.

## What the server stores

| Table | Contents |
|---|---|
| `auth.users` | The account: email and sign-in provider (managed by Supabase) |
| `sync_keys` | A random salt and a small encrypted value used to check the passphrase |
| `sync_items` | One encrypted blob per chat, Judge run, handoff, plus one for preferences; the kind of item; a keyed hash as its id; and when it last changed |

**Delete my account** in the app removes the user and all of their rows.
