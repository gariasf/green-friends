# Green Friends

Local-first iOS app for caring for houseplants: what you own, what each plant needs, what you did, and what needs doing today.

## Language

**Garden**:
All of the user's Plants with their Care Logs and photos, Archived ones included.
_Avoid_: collection, library, catalog (that is the Species list)

**Plant**:
An individual specimen the user owns and cares for. May reference a Species; a plant without one carries its whole care schedule itself.
_Avoid_: specimen, item

**Species**:
A read-only catalog entry (colloquial + scientific name) bundled with the app, carrying care defaults and whether it is toxic to pets, or that no reference settles it (no pet badge then). Never user-editable.
_Avoid_: variety, plant type

**Identify**:
Sending a plant's photo off the phone to learn which Species it shows, only when the user taps for it while adding a plant. Only catalog Species come back; the user picks one or none.
_Avoid_: scan, detect, recognise, AI

**Suggestion**:
One of up to three Species that Identify offers for a photo, with a confidence word. Choosing one sets the plant's Species as searching for it would.
_Avoid_: match, result, prediction

**Focal point**:
The spot in a plant's photo that every frame centres on, as far as the photo's edges allow. The phone finds it when a photo is added, and the user can correct it right then. A photo without one is framed on its centre.
_Avoid_: crop, focus area, saliency

**Display Name**:
What the UI calls a plant: its nickname where set, otherwise its species' colloquial name. A plant without a species must have a nickname.
_Avoid_: title, label

**Archived**:
A plant no longer cared for (dead, given away); reversible. Excluded from Needs Attention and the default Garden view; its Care Log and photo are kept.
_Avoid_: deleted, inactive

**Deleted**:
A plant or Care Event the user removed, typically a mistake; deleting a plant takes its Care Log and photo with it. Hidden everywhere, and the deletion survives Export and Import so an old backup never resurrects it.
_Avoid_: archived, erased (that is "Erase all data"), tombstoned

**Care Type**:
A schedulable kind of care: watering, fertilizing, or repotting. Notes are not a care type.
_Avoid_: task type, activity

**Care Schedule**:
The effective cadence for one care type on one plant: the plant's Override where set, otherwise the Species default. A plant with neither has no schedule for that care type and is never Due for it.
_Avoid_: routine, plan

**Override**:
A plant-level schedule for one care type that shadows the Species default as a whole: both seasonal intervals for watering or fertilizing, the single interval for repotting. Unset means the default applies; a missing Dormant interval inside a set Override means Paused.
_Avoid_: custom schedule, partial override

**Care Profile**:
A group of Species that share care advice (Tropical aroid, Succulent), bundled with the app and never user-editable. Each catalog Species points to one; its words say how to water, feed, place and pot, never how often.
_Avoid_: category, family (that is botanical), group

**Care Guide**:
What a plant shows of how to care for it: its Species' Care Profile, that Species' own care notes and Fun fact, for today's Season, beside the plant's real Care Schedule. A plant without a Species has none.
_Avoid_: instructions, tips, wiki

**Symptom**:
Something visible going wrong on a plant (brown tips, webbing), pests included, with its likely causes, how to tell them apart and what to do. Shared by every plant; a Care Profile puts its typical causes first. Only reading: what the user finds is kept as a Note.
_Avoid_: problem, disease, issue, diagnosis

**Fun fact**:
One sourced line about a Species, at the end of its Care Guide.
_Avoid_: trivia

**Season**:
Growing or Dormant, determined by an app-level growing-month range (default Mar–Oct); a range that starts and ends in the same month means Growing all year. A Species that rests in summer takes the range the other way round: its Growing season is the garden's Dormant months, and a garden Growing all year stays Growing all year for it too. Watering and fertilizing schedules carry one interval per season; a missing Dormant interval means that care type is Paused for the season.
_Avoid_: winter mode

**Paused**:
A care type with no Dormant interval during the Dormant season: nothing is due and nothing is scheduled until the Growing season resumes.
_Avoid_: disabled, skipped

**Care Event**:
A dated record that care happened on a plant (or, for a Note, that something was observed; for a Soil check, that the soil wasn't dry yet). Dated by calendar day, never by time of day (ADR-0005). May be backdated, edited, or deleted. A repot event also records the new pot size and soil.
_Avoid_: task completion, check-in

**Care Log**:
The per-plant history of Care Events. All derived state ("last watered", Due) comes from it; nothing derived is stored.
_Avoid_: history, journal, diary

**Current Pot**:
A plant's pot size and soil as they are now. Directly editable; logging a repot newer than every other repot sets it, while editing or deleting a repot event never changes it.
_Avoid_: last repot, derived pot

**Note**:
A free-text, dated Care Event for observations — diseases, pests, anything. The only disease tracking in v1.
_Avoid_: comment, disease record

**Soil check**:
A Care Event recording that a plant's soil wasn't dry yet, so its Due watering waits: watering comes Due again a quarter of its interval after the check (ADR-0011). Watering only; nothing else on it.
_Avoid_: snooze, skip, postpone

**Due**:
A care type on a plant whose next due date has been reached. Next due is the last matching Care Event (or the plant's creation, if never logged) plus the interval for today's Season, but never earlier than the first day of today's Season. Watering is also never earlier than a quarter of that interval after a Soil check. Repotting has no Season and is never held back to one.
_Avoid_: pending

**Overdue**:
Due, and the due date has passed. Overdue care persists until it is logged, or for watering until a Soil check moves it on; there is no snooze.
_Avoid_: late, missed

**Needs Attention**:
A plant with at least one care type Due or Overdue today. Defines the daily view.
_Avoid_: todo, urgent

**Daily Digest**:
The one notification of a day, at the user's chosen time, sent only on a day when at least one plant Needs Attention. Nothing due, no notification; Overdue care keeps it firing daily until it is logged or, for watering, checked.
_Avoid_: alert, push, per-plant reminder

**Export**:
A complete, portable snapshot of the user's data — plants, Care Log, photos, settings — as one shareable file. Species are referenced by ID with a name snapshot; the catalog itself is never included.
_Avoid_: backup dump, sync file

**Import**:
Merging an Export into the local data: the newer edit wins per record, deletions are preserved, and nothing is wiped. Importing into an empty install restores the Export. Either everything imports or nothing does.
_Avoid_: load, restore mode

**Sync**:
The phone keeping an encrypted copy of its Garden off the device, uploaded by itself after changes (ADR-0006). Off until the user turns it on. In phase 1 the phone is the only writer.
_Avoid_: backup, cloud, account

**Snapshot**:
One encrypted Export stored on the relay by Sync; the relay keeps one per day for 7 days and can't read any of them. Restoring a Snapshot is an Import.
_Avoid_: backup, cloud copy, sync file

**Pairing link**:
The link that carries Sync's key, after its `#`, to a browser or a new phone. Whoever holds it can read the Snapshots; Reset sync replaces the key.
_Avoid_: invite, login, join code

**Web view**:
The read-only browser client: Today, the Garden and each Plant screen, computed from the latest Snapshot for the browser's own day.
_Avoid_: web app, dashboard, desktop app

**Usage data**:
Counts of when and for what the app was used, such as a day it was opened, a plant added or a care logged, sent to the developer only while the user shares usage. Never a name, Note, photo, anything typed, a time of day, or anything that tells one phone from another.
_Avoid_: analytics, telemetry, tracking

**Crash report**:
An error and the place in the app's code where it happened, sent to the developer only while the user shares crash reports, with nothing the user typed or keeps in the Garden.
_Avoid_: bug report, diagnostics, log
