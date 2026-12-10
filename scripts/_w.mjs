import { planCapturePoints } from '../src/gen/battlefield.ts';
for (const pattern of ['wide','narrow']) { const out=[];
 for (let seed=1; seed<=30; seed++){ const c=planCapturePoints({preset:'village',seed,size:128,pattern}); const xs=c.flags.map(f=>f[0]),ys=c.flags.map(f=>f[1]); out.push(((Math.max(...xs)-Math.min(...xs))/(Math.max(...ys)-Math.min(...ys))).toFixed(2)); }
 console.log(pattern, out.slice(0,10).join(' ')); }
