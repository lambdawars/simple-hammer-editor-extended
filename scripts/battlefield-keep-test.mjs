import { planCapturePoints, captureBalance, generateBattlefield } from '../src/gen/battlefield.ts';
const o={preset:'village',seed:3,size:128};
const a=planCapturePoints(o); const keep=a.flags.slice(0,3);
const b=planCapturePoints({...o,seed:4},{flags:keep,teams:a.teams});
console.log(b.flags.length, keep.every((k,i)=>b.flags[i]===k), b.teams===a.teams, captureBalance(b.teams,b.flags).toFixed(3));
const {sketch}=generateBattlefield(o,b); console.log(sketch.markers.length);
