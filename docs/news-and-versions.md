# News and versions

## News for customers

Staff tell customers before something changes. One form writes news to the customer’s app, to LINE groups, or both. It is on **News and versions** in the Project menu, which needs no LINE and starts on the app alone (groups’ messages are used only when staff tick LINE), and on the Project’s LINE page under **News to groups**. The rules for groups are in [line-bots.md](line-bots.md#news-for-many-groups); the rules for the app are in `convex/domain/news.ts`.

- **Where the older tools are off** (no LINE, no file storage), news for the app alone and versions work as they do elsewhere, without pictures.
- **What it holds:** a title, the text in Thai and English, one picture if wanted and a day it starts. News for the app needs a title and text in both languages, since each person picks their own. News for groups alone needs only the languages its bots use, and may go without a title.
- **Who sees it:** all customers of the Project, or chosen ones. A chosen customer means everybody of it who can sign in to the Project, also people who join later; somebody who moves to another customer reads that customer's news from then on. A customer with nobody who can sign in can be chosen, and nobody reads it in the app yet. `newsIsFor` is the one function that decides this for a signed-in person. News saved with chosen people, before customers could be chosen, stays readable for exactly those people.
- **In the app:** one line stands at the top of the list until that person has opened or closed it. Opening shows title, day, picture and text, with older news under it. The news of the last 90 days is also listed under the list. Somebody who joins the Project later finds all news for everybody there, but is only interrupted by news whose start day has not passed.
- **When:** it shows once the 10 seconds of **Undo** have passed. When it also goes to groups and staff choose 8:00, the app waits with them. News for the app alone has no night to wait out. The app shows it even when LINE could not take it.
- **It works again** adds the ending under a problem in the app, also when no group had it. It has the same 10 seconds of **Undo**. The app shows it from then on, whatever LINE does: with the month’s messages used up the groups are marked and can be tried again. While a group that had the news, or still gets it, can be reached, the ending cannot go to the app alone.
- **Take back** takes news out of the app at any time and closes its picture. What a group was sent stays in its chat.
- **The picture** is a copy made by the browser (JPEG, at most 1024 px and 1 MB, without camera notes) and kept like the other [open pictures](line-bots.md#the-open-pictures): a random address that opens only while the news stands. It needs the file store (`MEDIA_FILES_URL`); without it the form has no picture field. LINE shows it only from an https address.
- Words and picture are erased once the app stops showing them (90 days), or 30 days after sending for news that only groups had or that was taken back. Keeping them for the app does not restart **Try again** or move the date on the staff page.

## Versions

A Project’s versions are named year, month and count, such as `26.12.03`. The next name is offered and staff may type another. A version has a day and an optional line.

- When a Ticket is closed with the closing sheet, staff may pick one of the latest versions. None is picked by itself. The customer reads “Fixed in version 26.12.03” with the closing lines, in the app and in the LINE group.
- The pick belongs to that close. Undo takes it back with the close, and a Ticket that is reopened shows none.
- A Ticket that nobody outside sees has no closing sheet. In a Project with versions, resolving it asks for the version alone; a Project without versions is asked nothing.
- **News and versions** lists the versions with their number of Tickets. Opening one reads what it fixed, 50 at a time. **Write news from this** starts news with the lines shown, to be edited. Restricted, archived and reopened Tickets are never listed or counted. If a read fails, its place says so and offers **Try again**.
- **Add version** never changes one that is there; **Change** does.
- The monthly report names the version beside what was changed.
- `./ticket version POS 26.12.03 --day 2026-12-30 --note "Printing"` adds a version (`--change` changes one that is there), and `./ticket update POS-0007 --status resolved --fixed-in 26.12.03` closes Tickets as fixed in it. Tickets that are already resolved keep what they were resolved with.
