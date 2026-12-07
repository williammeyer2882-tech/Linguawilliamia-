// Prototype de synchronisation. Ne charger qu’après activation explicite de la connexion.
const LIMITS = Object.freeze({ daily: 12000, checkpoint: 12000, review: 60000 });

function encode(value, limit) {
  const serialized = JSON.stringify(value ?? null);
  if (typeof serialized !== 'string' || serialized.length > limit) {
    throw new Error('Données de progression trop volumineuses ou illisibles.');
  }
  return serialized;
}

function pack(progress) {
  return Object.fromEntries(Object.entries(LIMITS).map(([field, limit]) => [
    field, encode(progress?.[field], limit)
  ]));
}

function unpack(data) {
  if (!data || data.schema !== 1) throw new Error('Version de progression inconnue.');
  return Object.fromEntries(Object.keys(LIMITS).map(field => [field, JSON.parse(data[field])]));
}

// Injecter les fonctions du SDK Firebase et le projet déjà configuré.
export function createProgressStore({ auth, db, doc, getDocFromServer, runTransaction, serverTimestamp }) {
  function signedIn() {
    const uid = auth.currentUser?.uid;
    if (!uid) throw new Error('Connecte-toi pour retrouver ta progression.');
    return uid;
  }
  const ref = uid => doc(db, 'learnerProgress', uid);
  function checked(uid) {
    if (signedIn() !== uid) throw new Error('Le compte actif a changé.');
  }
  return {
    async read() {
      const uid = signedIn(), snapshot = await getDocFromServer(ref(uid));
      checked(uid);
      return snapshot.exists()
        ? { progress: unpack(snapshot.data()), revision: snapshot.data().updatedAt }
        : { progress: null, revision: null };
    },
    async save(progress, expectedRevision) {
      const uid = signedIn(), destination = ref(uid), payload = pack(progress);
      if (expectedRevision !== null && typeof expectedRevision?.isEqual !== 'function') {
        throw new Error('Relis la progression avant de sauvegarder.');
      }
      return runTransaction(db, async tx => {
        checked(uid);
        const snapshot = await tx.get(destination);
        checked(uid);
        const revision = snapshot.exists() ? snapshot.data().updatedAt : null;
        const sameRevision = revision === null ? expectedRevision === null
          : expectedRevision !== null && revision.isEqual(expectedRevision);
        if (!sameRevision) throw new Error('La progression a changé sur un autre appareil. Recharge-la avant de sauvegarder.');
        tx.set(destination, { schema: 1, ...payload, updatedAt: serverTimestamp() });
      });
    }
  };
}
