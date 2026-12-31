import {randomBytes} from 'node:crypto';
import {IdentityStore} from './identity.mjs';
import {activationAdmin} from './activation.mjs';
if(process.env.PIPIMAO_TEST_MODE!=='1')throw Error('Isolated capacity fixture required');
const slots=Object.keys(JSON.parse(process.env.PIPIMAO_WORKER_POOL));
const store=await new IdentityStore('/home/pwuser/data',slots).open(), access=activationAdmin(store);
const codes=await access.issue(slots.length);
const sessions=[];
for(const [i,slot] of slots.entries()){
  const name='capacity-'+slot,password=randomBytes(24).toString('hex');
  const token=await store.register(null,name,password);
  await access.redeem(token,codes[i].value);
  if(store.remoteSlot(token)!==slot)throw Error('Incorrect capacity account binding');
  const count=Number(process.argv[2] || 1);
  if(count!==1)await access.windows({id:store.lookup(token).id,platform:'remote',deadlines:Array(count).fill(null),revision:0});
  sessions.push(token);
}
// Only the benchmark parent reads this private pipe. Never include it in logs.
process.stdout.write(JSON.stringify(sessions));
