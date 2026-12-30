# Studio login and user management

Studio stores business membership and permissions in Supabase PostgreSQL and issues four-hour sessions. Existing accounts use salted scrypt hashes until they complete [Supabase Auth enrollment](SUPABASE.md). Verified linked accounts use Supabase Auth for password checks.

## Production setup

Keep the STUDIO_POSTGRES Hyperdrive binding pointed to the existing Supabase database. On a fresh database, review and run [001-core.sql](../db/001-core.sql) in the Supabase SQL editor before launch. Restrict the records to the backend database role. Keep this data inaccessible to anonymous and authenticated Data API clients. Never embed database credentials in the browser.

Keep SIGNAGE_SECRET stable across releases. For a fresh deployment, generate it once with `openssl rand -hex 32` and save it as a Worker secret. Configure the separate administrator bootstrap secret SIGNAGE_ADMIN_HASH or SIGNAGE_PASSWORD. Check /api/health for databaseStatus ready and sessionConfigured true. This checks connectivity, not any individual password.

## Browser workflow

Use the same HTTPS origin as Studio. Send x-studio-browser on every request. The Worker sets a Secure, HttpOnly, SameSite=Strict cookie for four hours. The JSON token value "browser" is a placeholder. Keep credentials out of logs and local storage.

```js
async function studio(path, body) {
  const response = await fetch('/api/auth/' + path, {
    credentials: 'same-origin',
    method: body === undefined ? 'GET' : 'POST',
    headers: {'x-studio-browser':'1', 'Content-Type':'application/json'},
    body: JSON.stringify(body)
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || String(response.status))
  return data
}
// username and password come from the sign-in form
await studio('login', {username, password})
const identity = await studio('me')
await studio('logout', {})
```

Use POST /api/admin-session with the password only for the platform administrator. The business login requires a username. For a trusted non-browser integration omit x-studio-browser and pass the returned token in x-access-token on subsequent requests.

| Endpoint | Method | Purpose |
| --- | --- | --- |
| /api/auth/login | POST | Sign in an enabled Studio account |
| /api/auth/me | GET | Current administrator flag, selected studio, platformOnly and display name |
| /api/auth/profile | GET, POST | Read or update the signed-in profile using the existing /api/profile contract |
| /api/auth/users | GET, POST | Owner or platform administrator with a business selected via x-studio |
| /api/auth/logout | POST | Send {} to revoke this session |

## Manage a team

As an owner, fetch the directory before each change. A platform administrator must also send x-studio with the selected business ID. Use a unique username of 3–64 characters and a password of 12–256 characters. Specify permissions explicitly because omitting them grants all team permissions.

```js
const directory = await studio('users')
await studio('users', {
  version: directory.version, action:'create',
  username: newUsername, password: newPassword, permissions:['media']
})
const updated = await studio('users')
const member = updated.users.find(u => u.username === newUsername.trim().toLowerCase())
await studio('users', {version:updated.version, action:'disable', id:member.id})
```

Existing members also support enable, password, permissions and details actions with id and the latest version. Password changes and disabling invalidate prior member sessions. Permanent deleteTeam requires a platform administrator, a non-founder team ID and confirmation matching the username. For HTTP 409 reload the directory and review changes. For 401 sign in again, for 403 check owner permissions and selected business, and for 429 wait before retrying. For 503 check Worker configuration and database readiness.

## Supabase Auth mode

Check /api/health for supabaseAuthConfigured and supabaseAdminConfigured. Once enabled, /api/auth/login accepts either the linked email or Studio username in the username field. When the administrator UUID is configured, /api/admin-session requires email and password. An ordinary Studio account cannot sign in as administrator.

- POST /api/auth/forgot-password with email to request a recovery email.
- POST /api/auth/reset-password with token_hash, type (invite or recovery) and password to redeem a single-use link. Use 15 or more characters for administrators. Sign in again afterwards.
- POST /api/auth/users with action invite, version, username, email and permissions for new team members. Replace create in the example above with invite, remove password and add email.
- For an existing account send action link, version, id and email. Only platform administrators can link a business owner. The old username and password work until the link is redeemed. After acceptance, the old hash is removed and prior Studio sessions are invalidated.
- New business registration requires email confirmation. Administrator-created businesses use invitations.

Disabling or removing a member revokes their Studio access. It leaves the separate Supabase identity intact. Retire identities through Supabase after checking for other uses. If a directory update conflicts after an invitation was sent, reconcile that identity in Supabase before retrying. A provider account without a matching Studio record cannot access a business.
