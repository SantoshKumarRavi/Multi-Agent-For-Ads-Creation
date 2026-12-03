import { readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { loadConfig } from './config.js';
import { Database } from './database.js';
import { Auth, verifyPassword } from './auth.js';

// Demo account seeder: creates/verifies isolated brands and writes generated credentials only to ignored backend/.env.
const config=loadConfig(), db=await new Database().open(config), auth=new Auth(db,config);
let env=await readFile('.env','utf8');
try {
  // Ten independent demo brands exercise tenant isolation; re-runs preserve established credentials.
  for (const letter of 'ABCDEFGHIJ') {
    const name=`grapes_brand_${letter.toLowerCase()}`;
    const usernameKey=`TEST_USER_${letter}_USERNAME`,passwordKey=`TEST_USER_${letter}_PASSWORD`;
    const username=(process.env[usernameKey]||name).toLowerCase();
    const password=process.env[passwordKey]||randomBytes(18).toString('base64url');
    const [user]=await db.query('SELECT id,password_hash FROM users WHERE username=$1',[username]);
    if (user && !verifyPassword(password,user.password_hash)) throw new Error(`Stored password does not match ${usernameKey}. Existing users were preserved.`);
    const additions: string[]=[];
    if (!process.env[usernameKey]) additions.push(`${usernameKey}=${username}`);
    if (!process.env[passwordKey]) additions.push(`${passwordKey}=${password}`);
    if (additions.length) {
      env+='\n'+additions.join('\n')+'\n';
      await writeFile('.env',env,{encoding:'utf8',mode:0o600});
    }
    if (!user) {
      const created=await auth.register(username,password,`Grapes Brand ${letter}`);
      await auth.logout(created.token);
    }
    const session=await auth.login(username,password,'seed:'+letter);
    const identity=await auth.resolve(session.token);
    await auth.logout(session.token);
    console.log(`Verified ${usernameKey} (${identity.brand}). Credentials are stored only in backend/.env.`);
  }
} finally { await db.close(); }
