# Supabase Auth for Ligera Studio

Supabase verifies email ownership and passwords. Studio keeps business membership, screen permissions and browser sessions in the existing application. A Supabase account alone grants no Studio access. Keep the current login available while preparing the switch.

## 1. Prepare the existing project

1. In the [Supabase dashboard](https://supabase.com/dashboard), select the project used by the production `STUDIO_POSTGRES` binding. Back up the Studio database and record the active Worker deployment before linking accounts.
2. Check that the Data API denies `anon` and `authenticated` direct access to `signage_records` and `signage_usage`. For a fresh Supabase install apply [the privacy migration](../db/002-studio-privacy.sql) after the core schema. Keep the Worker database role's access. Studio should be the only route to these tables for customers.
3. Under Authentication, enable email/password, require email confirmation and allow new signups for business registration. Keep the default Confirm signup link using `{{ .ConfirmationURL }}`. Set the Site URL to `https://studio.bonappetitcafe.co.uk` without a trailing slash. Allow `https://studio.bonappetitcafe.co.uk/` and the recovery redirect `https://studio.bonappetitcafe.co.uk/#auth-recovery`. Check other applications using the same project before changing these project-wide settings.
4. Create a dedicated administrator under Authentication → Users with an email address you control. Verify mailbox ownership before assigning administrator access. Copy the user's UUID from that record. A project reference, email or business ID will not work.

## 2. Deliver invitations and reset emails

[Supabase's built-in mail service](https://supabase.com/docs/guides/auth/auth-smtp) restricts recipients to project team members. For customer email use [Resend SMTP](https://resend.com/docs/send-with-supabase-smtp). Its [Free plan](https://resend.com/pricing) lists 3,000 messages per month with a daily maximum of 100. Supabase rate limits also apply.

1. Verify a sending domain in Resend using its supplied DNS records. For example, use `mail.bonappetitcafe.co.uk` and a sender such as `studio@mail.bonappetitcafe.co.uk`. Preserve existing mailbox DNS records.
2. Create a sending-only key for that domain. In Supabase Authentication → Emails → SMTP Settings, enable custom SMTP. Use host `smtp.resend.com`, port `465`, username `resend`, the Resend key as password and the verified sender. Disable click tracking for authentication links.
3. Edit the invite and recovery [email templates](https://supabase.com/docs/guides/auth/auth-email-templates). Replace each default action link with the corresponding HTML below. The fragment keeps the one-time token out of the initial HTTP request.

**Invite user**

```html
<a href="{{ .SiteURL }}/#auth-recovery?token_hash={{ .TokenHash }}&amp;type=invite">Verify email and set your Studio password</a>
```

**Reset password**

```html
<a href="{{ .SiteURL }}/#auth-recovery?token_hash={{ .TokenHash }}&amp;type=recovery">Reset your Studio password</a>
```

## 3. Configure the production Worker

Open Cloudflare → Workers & Pages → signage-next → Settings → Variables and Secrets. Use runtime settings. Obtain both [API keys](https://supabase.com/docs/guides/getting-started/api-keys) from the same Supabase project. Never put the secret key in client code, Git, chat or a Vite variable.

| Setting | Value |
| --- | --- |
| `SUPABASE_URL` | Project URL, formatted as `https://<project-ref>.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | Publishable key beginning with `sb_publishable_` |
| `SUPABASE_SECRET_KEY` | Encrypted Worker secret beginning with `sb_secret_` |
| `STUDIO_AUTH_ORIGIN` | `https://studio.bonappetitcafe.co.uk` |
| `SUPABASE_ADMIN_ID` | Optional until administrator cutover. Set the verified UUID from step 1 only after testing business authentication. |
| `SUPABASE_AUTH_ENABLED` | Set to `1` last, after testing the configuration |

Preserve `SIGNAGE_SECRET`, the existing administrator credentials, Hyperdrive and R2 bindings. Deploy the Worker. Confirm [health](https://studio.bonappetitcafe.co.uk/api/health) reports `supabaseAuthConfigured: true` and `databaseStatus: "ready"`. These fields cannot confirm that credentials are valid or that email arrives.

## 4. Roll out one business at a time

1. Test the administrator account at [/admin](https://studio.bonappetitcafe.co.uk/admin) in a separate browser session. Keep your dashboard access until the complete flow passes.
2. In a test business, have the owner invite one team member with only the required permissions. For an existing member, use the link action on that exact account after confirming the recipient's email. A duplicate account could lose the original business association. The user must follow the invitation and choose a password. Existing Studio password hashes are not imported.
3. Sign in at [Studio](https://studio.bonappetitcafe.co.uk/) and check permissions. Request a reset, open the email, set a fresh password, then verify the old password and reused link both fail. Confirm a disabled account cannot sign in and that a team member cannot enter the administrator dashboard.
4. If delivery fails, check Supabase Auth logs, Resend delivery logs, the verified sender and both rate limits. Never share a reset URL, token or password in a support ticket. Pause new invitations if any check fails. Before rolling back code, check linked accounts and their recovery options. A Worker rollback does not reverse account changes or recall mail.
