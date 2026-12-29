# FDGSMS

An SMS platform for importing contacts, running text campaigns and answering
replies in an inbox, with optional AI replies.

| Folder | What it is |
|---|---|
| `client/` | The website: React 19 and Vite |
| `server/` | The API and background workers: Express 5 and MongoDB |

## Read this first: this app sends real texts

The server starts its campaign and AI reply workers automatically, every time
it runs. If it finds working Twilio credentials, it can text real people and
spend real money. On your computer:

- **Use a new, empty database.** Never connect to, copy or restore the live
  one. It holds customer data, and Twilio credentials saved in the database
  are used **even when the ones in `.env` are blank**.
- **Leave every `TWILIO_` credential and `OPENAI_API_KEY` blank** in
  `server/.env`.
- **Don't enter Twilio or AI keys** on the app's settings pages.
- **Use only made-up contacts**, like the ones in step 5.
- **Never commit** `.env` files, passwords, keys or customer data. This
  repository is public.

Without credentials, sending a text fails with an error. That is expected.

## Local setup

You need [Git](https://git-scm.com), [Node.js 22](https://nodejs.org) and
[Docker Desktop](https://www.docker.com/products/docker-desktop/), with Docker
running. The commands work in PowerShell, macOS and Linux terminals.

### 1. Get the code

```sh
git clone https://github.com/devofHifill/fdgsms-stable.git
cd fdgsms-stable
```

### 2. Start an empty database

```sh
docker run -d --name fdgsms-dev-mongo -p 127.0.0.1:27019:27017 mongo:7
```

It uses port 27019 so that it can't be confused with another MongoDB on your
computer. After a restart, bring it back with `docker start fdgsms-dev-mongo`.

Don't use `docker-compose.yml` for local work. It is the production setup.

### 3. Start the server

```sh
cd server
npm ci
cp .env.example .env
```

Open `server/.env` and change this line:

```ini
MONGO_URI=mongodb://127.0.0.1:27019/fdgsms_dev
```

Leave the rest as it is. Then start the server:

```sh
npm run dev
```

Wait for `MongoDB connected: 127.0.0.1` and
`Server running on http://localhost:5000`. Leave this terminal open.

### 4. Start the website

In your editor, create a file named `client/.env.local` containing:

```ini
VITE_API_URL=http://localhost:5000/api
```

Then, in a second terminal, from the project folder:

```sh
cd client
npm ci
npm run dev
```

Open <http://localhost:5173> and log in with the `ADMIN_EMAIL` and
`ADMIN_PASSWORD` from your `server/.env`. There is no sign-up page.

If Vite picks a port other than 5173, something else is using it. Close that
program first: the server accepts only certain local addresses.

### 5. Add made-up contacts

Save this as `test-contacts.csv` **outside** the project folder, then import it
on the Import Contacts page:

```csv
first name,last name,email,phone,domain
Alex,Sample,alex@example.com,2025550101,example.com
Sam,Tester,sam@example.com,2025550102,example.org
Jo,Averylongsurnamefortesting,jo@example.com,2025550103,example.net
```

Numbers from 555-0100 to 555-0199 are reserved for fictional use, so they
don't belong to anyone.

## Making a change

1. Start a new branch from the latest `main`:

   ```sh
   git switch main
   git pull
   git switch -c feat/short-name
   ```

   Use `feat/` for features, `fix/` for bugs and `docs/` for documentation.

2. Stay within the task. Ask before adding a package, or before changing
   anything the task didn't mention, especially sending, campaigns, opt-outs
   or the database.

3. For a visual change, check a 375px wide phone screen as well as desktop, and
   the loading, empty and error states.

4. Run the same checks that GitHub runs on every pull request:

   In `server/`:

   ```sh
   npm test
   ```

   In `client/`:

   ```sh
   npm test
   npm run lint
   npm run build
   ```

5. Push your branch and open a pull request into `main`. Include what changed,
   how to test it, and before and after screenshots for visual changes, using
   made-up contacts only.

The project owner reviews, merges and deploys. Please don't merge your own pull
request, even after it is approved.

## Where to find things

| To change | Look in |
|---|---|
| A page | `client/src/pages/` |
| The menu and page frame | `client/src/components/AppLayout.jsx` |
| Page addresses | `client/src/App.jsx` |
| Calls to the API | `client/src/services/api.js` |
| API addresses and their logic | `server/routes/` and `server/controllers/` |
| Database records | `server/models/` |
| Campaign and AI reply workers | `server/jobs/` |

Known work is listed in [PENDING-TASKS.md](PENDING-TASKS.md).

## If something goes wrong

| Problem | Fix |
|---|---|
| `MongoDB connection error` | Start Docker, then run `docker start fdgsms-dev-mongo` |
| `VITE_API_URL is not defined` in the browser console | Create `client/.env.local` (step 4), then restart the website |
| `CORS blocked for origin` | Open the website at `http://localhost:5173`, not `127.0.0.1` |
| `EADDRINUSE` on port 5000 | Another program is using the port. Set `PORT` in `server/.env` and the port in `client/.env.local` to the same free number, then restart both |
| `Phone verification is temporarily unavailable` or `Twilio credentials are not configured` when sending | Expected. Local copies must not send texts |

To start again with an empty database, delete the local one and repeat step 2:

```sh
docker rm -f -v fdgsms-dev-mongo
```
