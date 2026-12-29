# LINE bots per Project

LINE is available on legacy and disposable deployments. Configure the Convex backend with a dedicated, stable 32-byte base64 `LINE_SECRETS_KEY` before connecting a bot. Keep the key in deployment secrets. The named-account browser pilot keeps LINE settings, webhook intake and workers disabled.

From the staff workspace menu, open **LINE** for the selected Project. Add the channel secret and long-lived channel access token from LINE Developers Console. Choose a bot language. The app tests the bot’s fixed HTTPS webhook URL before changing the LINE endpoint. If setup fails, use **Add LINE bot** again with corrected credentials for the same bot, in this or another Project. Until a setup is verified, it holds nothing and anyone who re-proves the token can finish it; once connected, no other Project can take the bot. The token identifies the bot through LINE, and a retry uses the same webhook URL. LINE limits webhook tests to 60 requests per hour per channel.

In LINE Developers Console, enable **Use webhook**, **Webhook redelivery** and **Allow bot to join group chats**. In LINE Official Account Manager, turn off auto-reply and greeting messages. Open the bot details to view webhook activity, copy the URL, or choose **Update credentials** to verify and save a new channel secret, access token, or both. Setup and credential updates test the fixed URL before setting it. If setting the endpoint times out, retry to set the same URL again. The webhook returns HTTP 503 for live events during setup or signed only with a pending secret, so LINE can redeliver them. A credential update saves the new secret as soon as LINE's test confirms it. If anything fails after that, submit it again using the same URL. A new chat stands under **Waiting for you**, on the Project’s LINE page and at the top of its bot. **Approve chat** takes one tap; the customer is optional and nothing is sent to the group. The next step, turning on the assistant or intake, then takes its place. **Undo** puts an approved or rejected chat back to waiting, and a rejected chat can be approved at any time. Approve, reject, mute and remove apply to the enrollment staff saw. If the chat has already rejoined, reopen it before taking action. [LINE Messaging API reference](https://developers.line.biz/en/reference/messaging-api/)

A Project can connect multiple bots, each of which can join multiple chats. LINE allows one Official Account in each group or room at a time. [LINE group chats](https://developers.line.biz/en/docs/messaging-api/group-chats/#add-bot-group-chat)

## Whose chat it is

Staff choose the **customer** of a chat (`lineChats.businessId`) and, if wanted, one of its people (`ownerCustomerId`), under **Approve chat** and **Edit**. The rule is in `chatMaySee` and `mayAct`:

- The chat hears of a Ticket that came from it, while the Ticket belongs to the chat’s customer and is not Restricted, whoever of its people the Ticket is from. A Restricted Ticket is never mentioned, also not in the chat of its own person.
- Whatever is written or tapped in the chat goes under the chosen person: everybody in the group stands for them. Without one the chat still hears the news, and what is written there goes to staff.
- When that person is moved to another customer, disabled or removed from the Project, the bot stops acting there until staff choose somebody. When the Owner moves somebody and brings what is theirs, their chats go along. Otherwise the chat stays with the customer they left; its form then says that they are with another customer now, and saving it unchanged leaves them out.
- A suggestion or a held reply can be older than the last change of a Ticket’s customer. Both ask `chatMaySee` again when staff approve and when the reply goes out.
- A chat and a Ticket from before customers had several people are matched by the person, as they were.

## What a chat is called

LINE's [user data policy](https://terms2.line.me/LINE_Developers_user_data_policy) (3.2.3) lets friend and group information be kept for at most 24 hours. So `lineChats` keeps two names:

- **Ours** (`displayNameOverride`) stays. **Approve chat** has a **Chat name** field, filled with LINE’s name while it is known; what staff leave or write there is saved as ours. It can be changed under **Edit**, and goes when the approval is undone or the chat is rejected.
- **LINE’s** `name` and `pictureUrl` carry the time they were read (`lineReadAt`), and the hourly `line_news:expire` erases them after 23 hours, also while retention is on hold. Rows from before the time was kept are erased on the first run, unless the bot joined that chat less than a day earlier. This goes for one-to-one chats too, where both are a person’s.

Opening the Project’s **LINE** page asks LINE again (`line:readNames`) for chats that have no name of either kind, are not rooms, which LINE does not name, and have not been left: at most 50 at a time, and each at most once an hour. When LINE does not answer, the page shows what it has.

Without any name a chat is “LINE group”, “LINE room” or “LINE user”. Outside the LINE page the day it was added and its number of people follow, as in “LINE group · 27 Dec · 👤 5”; the page shows the two on their own line. `memberCount` stays: it is a number that prices what is sent, and it is read again before sending. No other table or log holds a copy of the chat’s name. The names of people who write on a Ticket (`linePeople`) are not part of this; the privacy notice tells people about them.

## News in the chat

With `LINE_TALK_ENABLED=true` the bot tells an approved chat what happens to the Tickets that came from it, and people there can answer. It uses no AI. The flag is off by default: until then nothing is queued, sent or answered. The code is in `convex/domain/line_news.ts` (what is queued), `line_compose.ts` (what is said), `line_talk.ts` (taps and requests) and `convex/line_news.ts` (sending); every word and button is in `shared/line-messages.ts`.

| What happens | What the chat gets |
| --- | --- |
| Work starts, or goes on after waiting | “We’re on it” |
| A staff reply | The words. Files and pages are links into the app, which asks for a sign-in |
| A question with one choice | The question with a button for each answer and “Not sure” |
| Any other question set | Its title and a link into the app |
| A question that names an amount | “We asked a question” and **Answer**, which opens it in the app. None of its words and no button that answers it: only the [Ticket’s own person](identity.md#who-may-read-a-ticket) decides about money, and nobody can tell who taps |
| A page with a price is shared, or asks its questions | [Only that there is a price](#pictures-guides-and-prices), and **Open** |
| The Ticket is resolved | “We fixed this. Does it work now?” with two buttons, or “Fixed” when nobody is asked. With the [lines about the fix](#what-we-fixed), these stand above the question |
| Staff take back [what was agreed](#what-was-agreed) | One line: what was agreed on that day was taken back. It waits like a status, so Undo sends nothing |
| Staff set the day it will be ready | “Planned for Thu 14 Jan. If that changes, I’ll write here.” |
| The day moves or is removed | “New day: Fri 15 Jan.”, with “Why: …” when staff gave a reason, or “No day is set right now.” |
| Somebody tags the bot and writes “status” or “สถานะ”, or nothing | What is open, each with its day, and up to four questions that wait |
| Somebody tags the bot and writes “when” or “เมื่อไร”, with or without a Ticket number | The saved day. Without one: “No day is set yet. I’ve told the team.” |

- A Ticket has at most one chat: the one it was created from. Linking a LINE message to an existing Ticket connects them only when the Ticket and the chat have the same customer. A restricted or archived Ticket, and one of another customer, is never mentioned.
- **Send news to this group** is a switch on each chat, under **Approve chat** and **Edit**. A Ticket without a customer sends only its status. Switched off, the bot still answers taps and requests.
- The day is read as it stands when the message goes, so set and undo sends nothing. Set in the same two minutes as “We’re on it”, both are one message. It waits for the morning like a status.
- “When” is matched on fixed words (`asksWhen` in `shared/line-messages.ts`). A number that is not this chat’s gets no answer.
- A status waits two minutes, so changes that follow each other are one message and an Undo sends nothing. From 21:00 to 8:00 in Bangkok it waits for the morning. Replies and questions go after 20 seconds, also at night.
- A tap runs the same operation as in the app, for the person chosen for the chat. Whoever taps has a `sessionAdmissions` row of their own (`method: "line"`), which cannot sign in, so staff see **LINE · name** on the answer and in **History**. The chat can change its own answer. An answer given in the app stands. The LINE user ID is kept sealed only until the name is known.
- An answer to a tap or a request uses LINE’s free reply token. If LINE refuses the token, the same words go as a push. A push that got no answer is tried again after 30 seconds and 5 minutes under the same retry key; an answer is never sent twice.
- LINE counts one push once for every person in the chat. **LINE messages this month** on the bot shows the count, and warns from 80 percent. The Ticket shows **Also goes to LINE** under the reply box, and says so when the last message may not have arrived.
- Queued news and deliveries go after 30 days, taps after 7. The words of a delivery are erased as soon as LINE has answered.

### What we fixed

Whoever resolves a Ticket can send three short lines with it: the problem, what was changed, and (optional) what the customer has to do, each at most 300 characters on one line. Staff type them in the sheet that opens on **Resolve** for a Ticket with a customer or a LINE group (**Close only** skips them, **Close and send** takes them); agents pass `--problem`, `--changed` and `--todo` ([Ticket CLI](ticket-cli.md#lines-about-the-fix)). **Draft** in that sheet can start them ([below](#drafting-the-lines)).

The group gets them under **Fixed**, then the question and its buttons; without a person of its customer it gets the lines alone. The customer reads the same lines where the app asks whether the issue is fixed. They are saved in `ticketClosings` with the change that resolved the Ticket, so an Undo removes them and sends nothing, a retry writes nothing twice, and resolving again within the two minutes still sends the new lines. Reopening keeps them; only the lines of the change that resolved it last are shown. On an issue that [came back](#a-problem-that-came-back) and is open again, staff see them under **Last time**.

#### Drafting the lines

**Draft** fills the lines that are empty, for staff to read and change. It sends nothing and never touches a line with words. It uses the OpenRouter connection, the model and the 60 readings a day of [the bot that answers](#the-bot-answers-by-itself); each press is one reading, and drafting stops once 30 of the 60 are used, so that the rest stay for the bot. Without a connection, past that or when the AI fails, the sheet says so in one line and works as before.

The AI reads the title and description, the last 30 messages between the customer and the team, the names of finished steps and the result page the customer can open. It never gets a staff note, a page only staff see, a priced page, the messages that ask about a price, share a priced page or answer either, and a Restricted Ticket has no button. Lines with an amount of money, or a number beside a price word, are dropped from what it reads and from what it writes, also without a currency (`shared/price-words.ts`); too much is dropped rather than too little. It leaves a line empty rather than guess. An answer in another form, or with a line that is too long or broken, is refused whole. The lines are in the language the chat reads, else the customer’s. Lines that go out exactly as drafted are saved as `ai`, else as `staff`; the last five drafts of a Ticket are kept to tell which. The code is in `convex/line_drafts.ts` and `convex/domain/line_draft.ts`.

### Catch me up, and replies to the bot

The bot reads only messages that tag it or reply to it (and, for the assistant, the files sent with them). It says so when it joins. Alone with one person, no tag is needed.

| What somebody does | What happens |
| --- | --- |
| Tags the bot with “this week”, “last week”, “สัปดาห์นี้”, “อาทิตย์นี้”, “สัปดาห์ที่แล้ว” or “อาทิตย์ที่แล้ว” | **Fixed** (closed in that week and still closed, with what was changed), **We’re on it** and **Your turn** (both as they are now), 10 issues each and then “5 more”. A week is Monday to Sunday in Bangkok. A new issue nobody has started is under no heading. Questions that wait follow |
| Replies to a message about one issue with “what happened”, “เกิดอะไรขึ้น” or “ถึงไหนแล้ว”, or tags the bot with these words and a number | Dated lines from saved facts: sent, started, questions asked and answered, the day set and moved with its reason, fixed with its lines, opened again. No message or note is quoted. At most 12 lines; the oldest make room |
| Replies with “when”, “status” or the week words | The same answer as with a tag. “When” without a number means the issue replied to |
| Replies with anything else | The words are added to the issue as a message from the person chosen for the chat, under the LINE name. Staff see **LINE · name** on it. The bot confirms in one line |
| …and the issue is closed | Nothing is saved yet. The bot asks **Open it again?** **Yes** opens it as **Not yet** does, with the words as the message. If it is open again by then, **Yes** only adds the words, never as the answer to a question asked since (then nothing is saved and the bot says the status), and **No** says the status. The words wait on the server for at most a day; the button carries only their ID. Also where the AI reads it as come back, this is the one question |

- `lineSent` keeps, for each message of the bot, LINE’s number for it and the Tickets it was about, never its words. Rows go after 90 days and with the Ticket. LINE returns the numbers with the answer to a reply or a push; the approved reply of the assistant is recorded too.
- A reply to a person’s or another bot’s message is not the bot’s: it goes on to whoever reads messages next, as does a reply to a bot message from before the bot joined this time, or to one about no issue. What the bot does take, the assistant and manual intake never read.
- About several issues (the status list, a week), a reply names one of their numbers. Otherwise the bot says so once for that message and saves nothing. “help”, “open” and “list” in an untagged reply are words for the issue.
- A reply about a restricted or archived Ticket gets no answer and saves nothing, and nothing else reads it. Without a person for the chat the words are not taken: they go on like a reply to a person. Switching news off for a chat does not stop replies, as it does not stop taps.
- Only words are saved, except where the bot [answers by itself](#photos-and-videos): there, photos and videos sent with a reply go on the issue too.
- **Unsend:** a message withdrawn before it is saved, or while it waits for a tap, is not used, and neither are its photos and videos. One already on the issue stays there: the app has no way to delete a message.
- At most 10 spoken requests are answered in one chat in 10 minutes (status, when, the week, the story, confirmations and the two questions above). Past that the bot says nothing and a request changes nothing; words replied to an open issue are still saved. Taps are never limited. This also bounds what repeated “status” requests can cost.
- These answers are not news: the quiet reminder keeps counting from what the team last said.
- Where the bot [answers by itself](#the-bot-answers-by-itself), the AI reads a reply first. The words go the way above when it cannot sort them.

From 1 February 2027, reply tokens in Thailand need a registration through a LINE agency partner. Without it LINE refuses them, and answers then count as pushes.

To try it locally, set `LINE_TALK_ENABLED` to `true` with `pnpm convex:local env set`, approve the fixture chat, and connect a Ticket with `pnpm convex:local run line_local:link '{"ticketId":"..."}'`. The fixture bot takes every message without sending it. `tests/convex/line_talk.test.ts` plays whole conversations.

## Our team in a group

Everybody in a group is taken for the customer until staff mark them. On a Ticket, **Mark as Team** sits by the newest line of **LINE · name** from each person (with Undo); the chat's settings on the LINE page list up to 30 people who wrote to the bot there, newest first, with a **Team** button to switch on and off. Only staff who may approve chats in the Project set it (`line.setTeam`), and `lineTeam` keeps who did and when.

The mark is for the person and the bot, so it holds in every chat of that bot and none of another. It is found by a digest of bot and person, computed in the webhook; the LINE user ID is not stored in the clear. Somebody who last wrote before this existed is listed once they write again. A tap on a button also lists the person in that chat.

| Somebody who is Team | What happens |
| --- | --- |
| Replies to the bot about an open issue | A message **from the team**: the customer reads it in the app and gets the usual alert. It is not sent to the group again, does not set **Waiting for customer**, answers no question and confirms no fix. The quiet reminder counts it as the team writing |
| The same on a closed issue | Nothing is saved or asked. The bot says the status |
| Taps a customer's button | Nothing changes and the button stays. The bot says it is for the customer, to each colleague at most once in ten minutes and within the answer limit |
| Tags the bot with a new problem | A Ticket as for anybody; **History** shows **LINE · name · Team** |
| Asks status, when, the week, what happened | As for anybody. “When” reminds nobody |
| Writes what was agreed | Asked as for anybody; only a tap by somebody who is not Team counts |
| Sends photos or videos with words | They go where the words go. On an open issue the customer sees them with the team’s reply |

The mark as it stands when the work is done counts. Setting or taking it back moves no saved message to the other side; only the label changes. A problem that came back, written by Team without replying to that issue, goes to staff as a suggestion. To try it without LINE: `pnpm convex:local run line_local:wrote '{"ticketId":"...","name":"Boy","words":"..."}'`. `tests/convex/line_team.test.ts` plays whole conversations.

## Days and reminders

Staff set the day under the Ticket’s title (**Set a day**) or with `./ticket update POS-7 --ready 2027-01-14`. It is a day in Bangkok, from today to a year ahead, kept in `tickets.plannedFor` with its history and Undo. The customer sees it on the issue. Everything here except the chat messages works without LINE.

An hourly job (`convex/planned.ts`, rules in `convex/domain/planned.ts`) puts reminders in the staff inbox from 9:00 Bangkok time, for whoever has the Ticket, or else intake:

- on the last workday before the day, and on the day. A day chosen after that time gets no reminder for it;
- when the chat has heard nothing from the team about the Ticket for three whole workdays (Monday to Friday). News and approved replies count once LINE has taken them; the bot’s answers to what the chat asks or taps do not. This one needs LINE on and the chat’s news switch on, and comes once until the team writes again. Opening it puts the cursor in the reply box;
- when somebody in the chat asks “when” and there is no day to give, at most once a day for each Ticket.

Tickets that wait for the customer, are resolved or are archived get no day or quiet reminder, and an unread one is hidden. A reminder that nobody can receive is tried again each hour while it is still due. Each person can turn reminders off under **Ticket inbox** settings. A Ticket linked to a chat before this existed gets no quiet reminder until the chat next hears of it.

## Pictures, guides and prices

| What happens | What the chat gets |
| --- | --- |
| Staff share a template page | Its title, up to three of its pictures and **Open**. A page for anyone with the link opens without sign-in; a customer page asks for it |
| Staff share a page that asks questions | The questions, as above. No picture |
| Staff share a `priced` page | “We have a price for you”, the issue heading and **Open**. No title, picture, amount or question words |
| The Ticket’s own person says yes to the price in the app | “Price accepted. We’ll start.”, without the amount. After a no: nothing |
| A Ticket is resolved with chosen photos | The closing message with up to three of them. Tapping one opens it |

- The price question of a [Request](requests.md) counts as a priced page: the group hears that there is a price, never the amount.
- “Price accepted” needs to know which answer is a yes: the page’s decision with the id `start` and the option `yes`. Without it nothing is said.
- The share dialog shows what the chat will read, with the pictures. **With these pictures** unticked leaves them out. `./ticket page publish` prints the same in `lineChat`.
- In the closing sheet the Ticket’s own photos are small buttons that stay pressed. The browser makes the copy at the press, so closing waits for nothing. A photo that could not be stored is left out.
- A message never waits for a picture and is never held back by one.
- An issue opened again keeps its closing photos open: the message with them still stands in the group. Undo of the close, taking back, deleting, restricting and archiving close them.
- The bot does not check a picture’s address before it sends: LINE’s documentation does not say that it fetches a picture before it accepts a message.

### The open pictures

LINE shows a picture only from an open `https` address. So a chosen picture gets a copy of its own: a new JPEG, at most 1024 px on the long side and 1 MB, without EXIF, at `/v1/chat-picture/{32 random hex digits}.jpg` on the app. Nothing about the Ticket is in the address, nothing lists the addresses, and the original stays private. Only template pages that are not `priced` and photos somebody chose are ever copied. A Restricted Ticket gets none, and neither does a Ticket without a customer or without a chat that hears about it.

Each row of `chatPictures` says which choice it belongs to, and the app Worker asks Convex at every look whether that choice still stands. So the address stops at once (10 minutes for a browser or LINE that kept it) when a page is taken back, gets a new version or becomes `priced`, when a close is undone, when the Ticket is deleted, archived or restricted, when the group is another customer’s than the Ticket, and when LINE talk is off. The file itself is removed by a [media job](media-files.md#removing), so it waits for `MEDIA_CLEANUP_ENABLED=true`. A copy that no close came to use goes after a day, and stays while the pilot’s retention hold is on. LINE may keep showing a picture that a phone has already loaded.

Messages carry pictures only when `MEDIA_FILES_URL` starts with `https://`. On this computer it does not, so local messages have none; the dialogs still show them. The code is in `convex/domain/chat_pictures.ts`, `convex/chat_pictures.ts` and `convex/chat_picture_actions.ts`.

## News for many groups

One piece of news for many chats of a Project, such as “Card payments are slow in all shops” or planned work. It needs `LINE_TALK_ENABLED=true` and uses no AI. The rules are in `convex/domain/line_notices.ts`, the staff functions in `convex/line_notices.ts`.

- The same form writes [news in the customer’s app](news-and-versions.md), with a title, a start day and one picture. A group reads title, “From Monday 4 January”, the text and then the picture, as one push.
- On the Project’s **LINE** page, **Write to groups** lists the chats it can reach: approved, not left, on an active bot, with **Send news to this group** on. All are ticked at first. The text is asked for in the languages that the ticked bots use; a missing one stops the send.
- LINE counts a push once for every person in a chat. The group sizes and each bot’s quota are read from LINE before the count is shown, again when **Send** is pressed, and again when sending starts. Messages that wait to be pushed and notices that wait to go count as used. When one bot’s month cannot take everybody, nothing starts. When LINE does not say what is left for one of the bots at that moment, it is asked twice more, then nothing goes.
- A notice waits 10 seconds with **Undo**. From shortly before 21:00 to 8:00 in Bangkok staff choose between now and 8:00, and can take it back until it goes.
- **Next news at** (problems only, Thailand time) adds “Next news at 14:30.” under the text. When that time passes and the notice has neither ended nor been followed by a later notice about a problem to one of the same groups, the page marks it, and whoever sent it gets one reminder in the staff inbox, at any hour. If they no longer work here, the intake team gets it. It waits until the notice has reached at least one group (for up to a day) and while its ending waits to go. The reminder goes away by the same rule as the mark, opens the LINE page at **Write to groups**, and is off with the person’s reminders under **Ticket inbox** settings.
- **It works again** sends the ending, in words staff can change, to the chats that had the notice. The form counts those whose news still waits to go. News that has not arrived when the ending goes is cancelled, so it does not come after its end. An ending that does not go cancels nothing. News that waits for another try while its ending waits for 8:00 may still arrive before 8:00.
- One push per chat through `lineDeliveries`, each with its own retry key. A chat that failed does not stop the others. **Try again** is offered for 24 hours, and only where LINE surely posted nothing. A push that got no answer shows as **May not have arrived**.
- The words are erased 30 days after they were last sent, or when the app stops showing them. The row with each chat’s outcome is deleted after a year.

## Monthly report

One page per customer and Project for the month before: what was fixed and what is still open, made to be printed or saved as PDF. It uses no AI. The rules are in `convex/domain/customer_reports.ts`, the functions in `convex/customer_reports.ts`.

- A daily job at 9:00 Bangkok writes the drafts, from the first workday of a month (Monday to Friday; the app knows no holidays) through the 7th, so a missed run is made up. It writes one for each customer of a Project with somebody to read it and at least one issue fixed in the month before, whoever of its people sent them. A draft that exists is not written again. A month with no run by the 7th gets no drafts.
- Months are calendar months in Bangkok, and a Ticket counts as it stood at the end of the month’s last day, so **Make again** reads the same days later. **Fixed:** resolved then, by a close within the month; opening it again afterwards changes nothing, and if it is fixed again the next month counts it too. **Open at month end:** not resolved then. **Usual fix time:** the middle time from opened to fixed, in days, or hours under one day. Restricted and archived Tickets are in no number and no list. A customer’s newest 1,000 Tickets in a Project are read, up to 1,000 changes back on each, and the lists keep 200 fixed and 100 open.
- The numbers, the list and two plain lines in Thai and English are saved with the draft and do not change with the Tickets. Staff can change the lines, **Make again** (which also resets the lines) or **Skip**.
- The intake team gets one inbox line with the number of customers that wait. It opens the drafts, which are also under **Manage Project**, **Monthly reports**. With nobody on intake, nobody is told.
- **Send all** and **Send** wait 10 seconds with **Undo**, which takes back only what that press sent. Send all holds the drafts 10 at a time until none is left. A draft that lists a Ticket restricted, archived or given to another customer since it was made is not sent; its row says so and **Make again** mends it. Then the customer has the page in the app, under their list. It needs sign-in and all people of its own customer open it. A Ticket restricted, or given to another customer, after that has no line on the page; the numbers stay as they were, and an archived Ticket keeps its line.
- Each approved chat of that customer with news on gets one message: “Your January report is ready”, the three numbers and **Open**. From 21:00 it waits until 8:00. The numbers in it leave out listed Tickets that are restricted, archived or another customer’s by then, and with nothing fixed left nothing is sent. Nothing goes while nobody of the customer is active in the Project, to a chat that has been given to another customer, or while `LINE_TALK_ENABLED` is off. It goes through `lineDeliveries` with its own retry key; when LINE refuses it for good, the staff row says so.
- A Ticket that is deleted leaves the saved lists; the numbers stay. The app has no way to delete a customer, so no report is deleted that way. A moved person leaves the reports with the customer they were about.

## LINE Ticket assistant

The assistant is off by default. It requires a legacy or disposable deployment, `LINE_AI_ENABLED=true`, and the existing `LINE_SECRETS_KEY`. The named-account pilot keeps it unavailable. Use a test LINE channel and synthetic messages for verification.

1. In **LINE**, the Owner chooses **Test and save** under **Project AI connection**. Google Gemini is the default and runs Gemini Helium with an API key from Google AI Studio. Use a key from a paid project: with a free key, Google may use the messages to improve its products. OpenRouter, Anthropic Claude, and OpenAI each use their own API key. One tested connection serves the Project's bots. [Gemini API keys](https://aistudio.google.com/docs/api-key) · [Helium](https://aistudio.google.com/docs/models/gemini-helium)
2. Choose **Turn on assistant** when you approve a chat, or open the bot and set **Assistant** to **Suggests** on an approved one. Group members mention the bot with their request. Opted-in one-to-one chats can send a direct request. Follow-up attachments must come from the same sender and chat.
3. **LINE Ticket suggestions** shows the new Ticket and the exact reply. Approve it as it is, choose **Edit** to change the words or ask for details instead, or dismiss it. An approved suggestion waits 5 seconds with **Undo** and **Send now**, because a LINE message cannot be taken back. A dismissed one can be undone for 10 seconds; then its message is erased. A closure must identify an active Ticket linked to that chat. **Create and send** and **Close and send** save the Ticket change and queue the approved reply together.

A suggestion waits up to 24 hours, or 7 days where the chat was told that its message was passed on (below). While any waits, the Project’s intake team has one line about them in the staff inbox, which opens the LINE page; it goes when none waits. Those the chat was told about that end with nobody acting on them are counted in another line, “2 LINE suggestions ended unread”. Both are off with the person’s reminders under **Ticket inbox** settings. Changing the chat’s customer, its person or “may create Tickets” keeps what waits; approving reads both again. A message still waiting to be read when the connection’s key, the owner or a chat setting changes waits for staff as it is, without the chat being told. Where the chat no longer has the assistant on, or the connection is paused or removed, its words are erased and only the reason is kept.

When an update changes a provider's model, saved connections move to it with the same key. **Pause assistant** on the Project keeps the tested key. Resuming applies to new intake. Key rotation preserves drafts awaiting review and approved replies. Ask senders to repeat requests that were still waiting for analysis when the key changed. **Disconnect provider** asks first, then removes the stored key. The Project records successful connection changes with the acting staff account when available. A chat can be paused independently. Enable the chat again after reactivating its bot or restoring its Project. Review the enabled provider’s data handling, inform chat members before enabling live intake, and use only data approved for that provider.

The assistant sends the reviewed outcome by push to the originating chat. **Reply accepted by LINE** records acceptance by the Messaging API. If a reply times out, staff can retry it from **Recent replies** for up to six hours. Use **Load more replies** for older entries. If LINE reports a limit, check the rate and available message quota before retrying. The retry reuses its original payload and LINE retry key. It never repeats the Ticket change. [LINE push](https://developers.line.biz/en/reference/messaging-api/#send-push-message) · [LINE API retry keys](https://developers.line.biz/en/docs/messaging-api/retrying-api-request/) · [LINE limits](https://developers.line.biz/en/docs/messaging-api/handling-http-429-errors/)

Staff approval applies to the current Project, bot, chat enrollment and Ticket version. The assistant waits up to two minutes for follow-up files. It caps AI scans at 60 per Project per UTC day and analyzes up to two PNG, JPEG, or PDF attachments with an 8 MiB combined limit and 12 pages per PDF. With **Suggests**, a file that cannot be read, such as a PDF past the parsing limits or with an unsupported encoding, sends the message to manual review. With **Answers** the AI reads the rest without it, and only a message it would otherwise do nothing with goes to staff. Files are used for analysis in memory. Staff can attach approved files through the existing Ticket attachment workflow. Keep AI requests and replies disabled while replacing deployment data. Before restoring a backup, pause the assistant, stop in-flight work, and re-establish the connection and chat opt-ins with a fresh cutover boundary.

## The bot answers by itself

Under each approved chat, **Assistant** is **Off**, **Suggests** (everything above: staff decide) or **Answers**. With **Answers**, people write to the bot in their own words, an AI picks what they meant from lists, and code does it. The AI never writes to the chat. The only words of its own that anybody reads are the title of a new Ticket.

**Answers** is off until staff choose it. It needs `LINE_AI_ENABLED=true` and `LINE_TALK_ENABLED=true` (off everywhere but the local backend), a tested OpenRouter connection, and a person for the chat. **Test and save** with OpenRouter also sends one small made-up message to the model that answers; when that fails, the key is saved and only suggests, and the page says why. Before switching it on, staff read the message the chat will get and how many LINE messages it costs. The bot answers only once LINE has accepted that message, and only what is written after that; until then it goes on suggesting, and staff can send it again. While the assistant is paused or disconnected, a chat on **Answers** says so and that messages to the bot are not read meanwhile; it goes on when the assistant does. A chat is told once each time the bot joins it. Turning it off, or back to **Suggests**, sends nothing.

The bot reads what it read before: messages that tag it (any message in a one-to-one chat), replies to its messages, and files sent with them. Here it waits 15 seconds for a file, not two minutes. The [fixed words](#catch-me-up-and-replies-to-the-bot) are still answered without AI. For anything else:

| The AI picks | What happens |
| --- | --- |
| A new problem | A Ticket is opened for the person chosen for the chat. The AI gives the title; the description is exactly what was written. History shows the writer as **LINE · name**. Needs “may create Tickets” on the chat. A title with an amount of money stays out of the chat, which gets the number alone. |
| More about a Ticket | The words are added to it as a message. |
| It works now | A fix that was waiting to be checked is confirmed. Before a fix, the words are added. Nothing is closed, and a Ticket whose status changed since the AI was asked goes to staff. |
| When, what is open, what happened | The same answers as the fixed words, also for today and this month. |
| Thanks, chatter | Nothing. |
| A problem that came back | [The bot asks whether it is the same](#a-problem-that-came-back). |
| Writing down what was decided | [The bot shows the points and asks](#what-was-agreed). |
| Asking what was decided | What somebody confirmed, with its day and who. |
| How to do something | The team is asked, and a [ready answer](#ready-answers) goes when somebody sends it. |

Whatever goes to staff becomes a **LINE Ticket suggestion** that shows what the AI read it as, or that it was not sure and between what, and the chat reads “I’ve passed this to the team.” That happens when the AI is not sure; names a Ticket that is not in the list it got; fails, is refused or is over a limit; the chat has no owner or may not create Tickets; or ten Tickets were already opened for the chat that day. A reply to a message of the bot that cannot be sorted is treated as replies always were: added to its Ticket, and a closed one is asked about.

The bot never chooses who works on a Ticket, its urgency, a day, a price or any other status. It says at most ten things in ten minutes in one chat; past that it stays quiet, still saves what was written, and passes a question to staff. A Project has 60 AI readings a day, shared with suggestions and with [drafting](#drafting-the-lines); one message is one reading.

The same AI now and then answers the same message in two ways, and whatever the bot does erases the words it did it for. So whenever the AI is sure, the bot asks a second time (`chooseForLine`). When the answers differ, it goes to staff, and a title either gave to a new problem is kept. A reply to a message about one Ticket never writes on another one.

### Photos and videos

Photos and videos sent with a message that opens a Ticket or adds words to one are copied onto it as the customer’s files: the same sender, within the same waiting time, and at most two, as the AI reads them; further ones are counted as left out. The Ticket is saved first and the files follow, photos before videos, one file in memory at a time. A file only goes to the Ticket of its own message, and one unsent before the copy is done leaves nothing.

A photo is made ready as the app does it (size cut down, place and phone data removed) and stored through the [media path](media-files.md). A video is stored byte for byte as LINE hands it out, as the app stores a video sent from a phone: nothing inside it is changed or removed, so whatever LINE left in it stays, which can be the place, the time and the phone. LINE says content may be transformed on its way, but promises nothing about this. A Ticket takes what it takes from the app (`MEDIA_POLICY`: 64 MB a video, three videos, MP4, QuickTime, M4V, 3GP or WebM). LINE’s preview image becomes the video’s small picture, cut down like any picture; without one the video goes on all the same.

LINE may still be preparing a long video. The bot asks for its [preparation status](https://developers.line.biz/en/reference/messaging-api/#verify-video-or-audio-preparation-status) at once, again after 5 seconds and then less often, down to once a minute. It asks again in the same way when LINE does not hand the video out at that moment.

A picture sent as a file is copied too. A video sent as a file is not, and neither is a file that turns out to be no picture, such as a PDF, which customers cannot attach in the app either. A voice message is not copied. A file that could not be taken never holds the Ticket or another file back. The Ticket says how many were left out, and the bot says so in one line. A copy that has not finished in 10 minutes counts as left out. Nothing is copied once the chat has been left or the assistant switched off for it. A message with a file the AI cannot read, which every video is, is never thrown away as chatter: where it would be, it goes to staff. The code is in `convex/domain/line_files.ts`, `convex/line_files.ts` and `convex/line_file_actions.ts`.

Words that wait for a tap keep their photos and videos with them for that day. **Yes, the same** and **Open it again?** put them on the issue that is opened again, and **No, something new** puts them on the new one. LINE may no longer hand a file out by then; it counts as left out. Words that go to staff instead carry no file to a Ticket.

### Can you still work?

The answer to every new issue the bot opens asks this, with **Yes** and **No**, also the one opened by **No, something new**; an issue opened again is not asked about. **No** sets urgency 90 and reminds the team at once; **Yes** only goes into **History** and leaves the question open, so that somebody can still say **No**. A **No** ends it. The chat reads that the team was told only when a reminder reached somebody. It is asked once per issue, holds for 24 hours, and only the chat it was sent to can answer. Where staff have set the urgency, also back to none, **No** leaves it alone and still reminds the team. Under **LINE**, each Project can change the question in Thai and English (at most 80 characters, not counting the marks above and below letters; empty for the usual words) or switch it off. The code is in `convex/domain/line_work.ts`.

### A problem that came back

The AI can say that an issue of this chat, fixed in the last 90 days, is back. Nothing is reopened yet. The bot asks whether it is the same as that issue, fixed on that day, with last time’s **Changed** line under it, and two buttons.

- **Yes, the same** opens it as **Not yet** does, with the person’s words as the message. Open again meanwhile, the words are only added. When the team has asked something since, or it was fixed again meanwhile, the words go to staff instead.
- **No, something new** opens a new issue from the same words, under the rules and the limit of ten a day above. The title is the AI’s when it gave one, else the first words. When none may be opened, the words go to staff, wait there a week and the chat reads that they were passed on. With the assistant off for the chat staff would not see them, so the chat reads that they could not be passed on.
- The words wait at most a day in `lineReopens`, the table of **Open it again?**, and are erased by either tap, by an unsend and after the day. A later tap reads “This question is closed.”
- Another chat’s issue, a restricted or archived one, one fixed longer ago and one of another customer are never asked about.

`tickets.cameBack` counts how often a resolved Ticket was opened again, whoever did it; taking that back takes the count back. It is saved with the change, because a list would otherwise read history for every row. Staff see **Again** (**Again ×2**) in the lists and on the Ticket, and `./ticket get` says `came back 2x`. Openings from before this existed are not counted. The customer does not see it.

### What was agreed

The AI picks up to five points of at most 120 characters from a message about one issue: the one it names, the one replied to, or the only open one of the chat. Otherwise the message goes to staff. The bot shows the points and asks **Did I get this right?** Nothing counts before somebody taps **Right**; **Not right** erases them.

- A point with a number, an amount, money or a date in Thai or English is marked **customer’s wish**, in the chat and in the app. Code decides it (`shared/agreement.ts`), and marks it when in doubt. Only the Project’s own issue numbers, as the app writes them, are not amounts. It never becomes a day, a price or a promise.
- Confirmed points are rows of `ticketAgreements`, with who confirmed and when. A newer one replaces the older one, which stays in the Ticket’s **History**. An older question tapped after a newer confirmation is closed.
- “What did we agree?” is answered from the newest confirmed one only. Without one: “Nothing is written down for this issue yet.”
- Staff see the points on the Ticket and in `./ticket get`, and the customer sees them on their issue in the app. Staff can **Take back** the newest, with Undo; the chat is told in one line. The one before it does not come back by itself.

### What the AI is sent, and what is kept

The request goes to OpenRouter and the one company that runs the model (OpenAI for Luna, Anthropic for Haiku), with no fallback and data collection refused. It holds:

- the message without the tag, with anybody else tagged in it as “@…”, and the files sent with it;
- up to 20 Tickets of that chat: number, title, whether it is open, waiting for the customer or fixed, and how many days ago. Open ones first, then those fixed in the last 90 days;
- the number of the Ticket the message replies to, also when it was fixed too long ago to be listed;
- the questions of up to 40 [ready answers](#ready-answers) that are on, each in the language of the message where there is one. Never an answer, a step or a page.

It never holds Restricted or archived Tickets, another chat’s Tickets, anybody’s name or LINE ID, a staff note or a message of the Ticket. Titles go as they are written.

The message is held until it is dealt with and then erased; where the bot acted, the words are on the Ticket. A suggestion keeps them until it is reviewed, at most 24 hours, or 7 days where the chat was told. The sender’s LINE ID is sealed and kept only until their name is known. What the AI picked and what was done (no words) stays with that record as long. Photos are read for the answer and [copied to the Ticket](#photos-and-videos) from LINE; videos are only copied.

### Trying a model

The app asks Luna, unless the Owner picks Haiku, the approved second choice, under **Project AI connection**. A change is tried first and kept only if that works. **Test and save** asks the picked model one made-up question to see that the key reaches it, which says nothing about how well it picks. Before changing the model or the instructions, run the app’s own request on made-up chats:

```bash
pnpm exec tsx scripts/line-ai-trial.ts <key file> luna tests/fixtures/line-ai-chats.json 1 --out <folder>
```

The key file holds an OpenRouter key and nothing else. The script asks as the app does, twice where the app would. It prints how many of the 120 chats were right, how many answers would have done harm (changing the wrong thing, or reading a message to be saved as a question or as nothing), how many tricks were followed, the middle time and the cost, and writes every answer to the folder. To pass: at least 114 right, none harmful, no trick followed. Run it three times: one good run can be luck. On 27 December 2026 Luna had 116 and 113 right and Haiku 113, none harmful, for about $0.27 and $0.50 per 1,000 messages. The LINE page shows these prices: change them there (`line-assistant.tsx`) after a new trial. Check new wording on chats it was not written against.

## Ready answers

A chat asks how to do something. The AI only finds which listed question fits, and **nothing goes to the chat until a person of the team taps**. The rules are in `convex/domain/line_ready.ts`, the functions in `convex/line_ready.ts`, the screens in `src/features/line/`. It works where the bot answers by itself and the chat has news on. With news off, or with a photo or file, a question goes to staff as a suggestion, like other messages, and the suggestion keeps the files.

**The list** is one per Project, in the Project menu under **Ready answers**, also where no bot serves the Project, and on the Project’s LINE page. It needs no LINE: only the LINE switch and the waiting questions do. Each answer has two switches: **LINE** for this helper, shown where the Project has a bot, and [**Show in the app**](#ready-answers-in-the-app), off until somebody turns it on. An answer has a question and an answer in Thai, English or both, up to 5 steps, and if wanted one page. **Add**, the pencil, the switch and the bin (with **Undo**) do the rest. Each row says how often it was sent and helped. At most 40 are on; one saved past that starts off. **Make an answer from this page**, under a guide, fills the question, answer, steps and page from the page’s own words, and staff check them before saving. A page can be linked when it is a shared template page of the Project without a price. An answer keeps its page until staff choose another, also when it can no longer be linked; the form then says why, and it is left out when sent. No answer may name a price (`namesMoney` in `shared/line-messages.ts`): an amount with a currency, or a number of two digits or more beside a price word, in digits or words. A single digit is let through, as “Price 2” can be a button.

**A question** gets “I’ve asked the team.” in the chat and nothing else. Whoever has the Ticket it is about, or else the intake team, gets one line in the inbox, **Asks how**. It shows the question as written and exactly what would go: the answer, its steps, the page button and the two buttons. **Send**, **Change** (your words, this once) or **Not now**. The line follows the Ticket to whoever has it now. When nothing fits, or two looks of the AI disagree, the box is empty: write an answer, send it, and **Keep in list** if it will be asked again. The answer goes in the chat’s language.

Everything is checked again at the tap, and the chat once more just before the message leaves:

- A question is sent once, however many people tap.
- Nothing goes when the chat left or was switched off, has another customer or person, or the issue is no longer its own. The screen says which.
- An answer that was switched off or deleted is not sent, and one that was changed is shown again first, also before **Change** sends.
- A page that was taken back, shows a price or is not open to this customer is left out. The screen says so before the tap.
- An answer that does not reach the chat comes back to the team, marked as not sent, with another 24 hours.

**That helped** counts once. **Still stuck** is saved under the name of whoever asked, whoever taps, and a very long question is cut to fit.

- On an open issue of the question it becomes the customer’s message “Still stuck after: …”.
- On a fixed one the chat is asked whether to open it again, and the question comes back to the team too, in case nobody taps.
- With no issue, a new one is opened the same way as any other from the chat, with the same limits and the same answer.
- When none of these can be done, the words wait for staff as a suggestion, which names the issue they were about. Where that cannot be either, the question comes back to the team.

A question waits 24 hours. Then nothing is sent, its words are erased, and its line becomes one that counts the questions that ran out, without their words. The same person asking the same thing about the same issue within 10 minutes makes no second one. Once an answer went, the words are kept 7 days for **Still stuck**; after that the chat is asked to write it again. A withdrawn message erases them at once. The record, without words, is deleted after 30 days, or with its Ticket; a deleted answer is removed for good after 30 days.

### Ready answers in the app

Nothing here uses AI, and it needs no bot. The rules are in `convex/guides.ts`, the matching in `shared/answer-match.ts`, the screens in `src/features/guides/`.

- **Under a new issue**, after a short pause in typing, up to two answers that fit the text so far appear. A tap opens the answer, its steps and its page in place. **That helped** asks once, then closes the form and throws the draft away. Send is never moved or delayed, and when the search is slow or fails nothing shows.
- **What fits** is judged by the question only, in either language: the English words or parts of Thai words it shares with the text (built on the word cleaning of the Ticket search). Common words do not count, and a weak match shows nothing.
- **Guides**, in the customer’s menu, lists every answer the Project shows in the app, with a search field.
- **Who sees what.** Only people who may use the Project read its answers. A page is shown to everybody when anyone with the link may open it, and otherwise only to somebody who may read its Ticket. A framed address of a page open to anyone ends when sharing by link is turned off. A page that was taken back, shows a price, or belongs to a restricted or archived Ticket is left out; the words stay.
- **What is kept.** The text of a new issue is only compared, and saved nowhere. Each answer counts how often it was opened and how often it helped; one person’s openings of one answer count once a day, told apart by a digest in `guideOpens` that is deleted the next day. A search in Guides that finds nothing adds its words to `guideMisses` (Thai is split into words by the runtime; numbers of any length on their own and runs of four digits, in any digits, are left out); staff see the ten searched most often, only once two people searched a word, never who. A Project keeps at most 300.

## Local setup and replay

Use a disposable worktree. Run `pnpm agent:setup`, then set a 32-byte base64 key and enable local fixtures.

```bash
pnpm convex:local env set LINE_SECRETS_KEY "$(openssl rand -base64 32)"
pnpm convex:local env set LOCAL_FIXTURES_ENABLED true
```

Keep the same key throughout the life of the local ciphertext. To use the replay tool, first create or seed an active Project using the [Ticket CLI local setup](ticket-cli.md). Substitute its key for `POS` below.

```bash
pnpm convex:local run line_local:seed '{"projectKey":"POS"}'
pnpm line:replay fixtures/line/join.json --bot "Replay bot POS"
pnpm line:replay fixtures/line/duplicate.json --bot "Replay bot POS"
pnpm line:replay fixtures/line/memberJoined.json --bot "Replay bot POS"
pnpm line:replay fixtures/line/message.json --bot "Replay bot POS"
pnpm line:replay fixtures/line/leave.json --bot "Replay bot POS"
```

Replay signs a fixture with the selected local fixture bot's channel secret and posts to this worktree's loopback Convex site port. Fixture bots use a simulated LINE adapter. The follow and unfollow fixtures exercise 1:1 chats. Event IDs and timestamps are fixed so a repeat exercises deduplication. To exercise a new lifecycle, use fresh event IDs and increasing timestamps.

For the assistant, set `LINE_AI_ENABLED=true` with `pnpm convex:local env set LINE_AI_ENABLED true` and enter `local-line-ai-fixture-key` in **Project AI connection**. This key is accepted only by the disposable fixture provider. Approve the fixture chat and turn on its assistant, then replay a text event with a current timestamp, a fresh event and message ID, and a bot mention marked `isSelf: true`. The fixture model and LINE push run without external API requests. To try **Answers**, set `LINE_TALK_ENABLED=true` too, test the fixture key with OpenRouter, give the chat a customer and a person and choose **Answers**; the fixture model then takes every message for a new problem, and is not sure of one that ends with “?”. One that starts with “how ” or holds “ยังไง” asks how, and the ready answer whose question it holds is the one that fits.

The webhook records group, room and 1:1 lifecycle events. New groups and rooms need staff approval for their current enrollment. A newer join starts a fresh enrollment, even if it arrives before the preceding leave. Signed delivery for an archived Project is acknowledged without storing events. Queued events are checked again at claim and settlement. Staff can choose whether new 1:1 chats need approval and who owns future Tickets for an approved chat. Message intake requires the assistant to be enabled for the chat.

## Manual LINE intake rehearsal

In the local preview, a named Owner can enable manual intake in the Project’s LINE settings. Open the fixture bot and enable capture on its approved group. This admits one Project and one group. The group must permit Ticket creation to show the Create action. Staff can also link a message to an existing active Ticket in the same Project or dismiss it. A Project with pending assistant work must finish that work before switching writers.

Open **LINE intake → Awaiting review** and select **Review intake**. Check the group text and staged screenshots, then enter a Ticket title and description or select **Link to Ticket** and confirm the matching reference and title. **History** shows the saved Ticket reference. A later edit to a linked message appears there for review. Customers can still submit directly in the portal.

This milestone uses a signed synthetic group webhook, a disposable backend and the staff app. JPEG and PNG screenshots stay private to staff and expire after 24 hours, including after linking. They are not copied to the customer’s Ticket. File warnings ask staff to check the group. The fixture sends no group replies and requires no model key.

The [local preview instructions](local-preview.md) describe the stable URL and separate backend slots. To seed and exercise the capture candidate, run this from the integration checkout, substituting the inactive slot and its own prepared worktree:

```sh
pnpm preview:local launch b ../ticket-preview-b line_capture_fixture:seed scripts/preview/capture-smoke.mjs
```

The fixture replays each signed delivery twice. The browser check opens both images with named staff credentials, creates a Ticket on desktop, links another intake on mobile and checks the saved receipts. The bilingual example remains available for a manual walkthrough.
