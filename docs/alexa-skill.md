# Personal Alexa skill

Creates a task with a list, and adds items to lists, by voice.

- "Alexa, tell seize the day to create a list called packing for Friday"
- "Alexa, tell seize the day to add sunscreen to packing"
- "Alexa, open seize the day", then "add socks to packing", "add charger", "done"

A list's name is its task's description. Only your unfinished tasks planned for
today through the next seven days are searched. An exact name wins; otherwise
the earliest task containing the spoken words.

## Setup

1. At <https://developer.amazon.com/alexa/console/ask>, signed in with the
   Amazon account your Echo uses, create a skill: **Custom** model, **Provision
   your own** hosting, language **English (US)**.
2. Under Interaction Model > JSON Editor, paste
   [`alexa/interaction-model.json`](../alexa/interaction-model.json), then save
   and build.
3. Under Endpoint, choose **HTTPS**, enter `https://<your domain>/api/alexa`,
   and select the certificate option for a trusted certificate authority.
4. In `/var/www/seizetheday/server/.env` on the server, set `ALEXA_SKILL_ID`
   (shown under Endpoint) and `ALEXA_ACCOUNT_EMAIL` (your SeizeTheDay login),
   then `sudo systemctl restart seizetheday`.
5. On the console's Test tab, enable testing in **Development**, and type
   "open seize the day". The reply says the account isn't linked. Copy the ID
   from `sudo journalctl -u seizetheday | grep ALEXA_USER_ID` into
   `ALEXA_USER_ID` in the same `.env`, and restart again.

Leave the skill in development; publishing it isn't needed to use it on your
own devices. It has no account linking, so it serves one Alexa user only.

The Test tab has no device time zone, so there "today" is the UTC date.

## Troubleshooting

Each request is logged: `sudo journalctl -u seizetheday | grep '\[alexa\]'`.
No line at all means the request never reached the app.

## Limits

- "Add ticket to Boston", with no list named, treats "Boston" as a list name if
  a task contains that word.
- The words "tell seize the day" are needed, or Alexa uses its own shopping list.
