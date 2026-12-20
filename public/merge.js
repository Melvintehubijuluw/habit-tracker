// Merges the habits on this device with those in the cloud. Per habit the newest version wins
// (by updatedAt). A deleted habit is kept as a tombstone, so it does not come back from another device.
//
// local:  [{ id, updatedAt, deleted?, habit? }]           habits and tombstones on this device
// remote: [{ id, updatedAt, deleted?, data? }]            documents in Firestore (data = habit as JSON)
// result: { upserts: [habit], deletes: [{ id, updatedAt }], pushes: [local record] }
//   upserts  remote habits that are newer than (or missing from) this device
//   deletes  habits deleted elsewhere that this device still has
//   pushes   local records that are newer than (or missing from) the cloud

export function planMerge(local, remote) {
  const byId = new Map(local.map((record) => [record.id, record]));
  const upserts = [];
  const deletes = [];
  const pushes = [];

  for (const doc of remote) {
    const mine = byId.get(doc.id);
    byId.delete(doc.id);
    const theirs = doc.updatedAt ?? '';
    const ours = mine?.updatedAt ?? '';

    if (!mine || theirs > ours) {
      if (doc.deleted) {
        if (!mine?.deleted) deletes.push({ id: doc.id, updatedAt: theirs });
      } else {
        const habit = parse(doc.data);
        if (habit) upserts.push({ ...habit, id: doc.id, updatedAt: theirs });
      }
    } else if (ours > theirs) {
      pushes.push(mine);
    }
  }

  // Never synced yet: everything that only exists on this device goes up.
  for (const record of byId.values()) pushes.push(record);

  return { upserts, deletes, pushes };
}

function parse(json) {
  try {
    const value = JSON.parse(json);
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}
