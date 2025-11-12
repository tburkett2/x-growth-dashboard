// db.js
import Database from '@replit/database';
const db = new Database();

// Namespaced keys for clarity
export const keys = {
    token: (uid) => `user:${uid}:token`,
    refresh: (uid) => `user:${uid}:refresh`,
    profile: (uid) => `user:${uid}:profile`,
    followersDaily: (uid, date) => `user:${uid}:followers:${date}`,  // YYYY-MM-DD
    schedule: (uid) => `user:${uid}:schedule:followback`,
    analyticsCache: (uid) => `user:${uid}:analyticsCache`            // { ts, tweets[], series[] }
};

export default db;
