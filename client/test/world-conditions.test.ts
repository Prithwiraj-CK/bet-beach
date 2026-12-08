import test from 'node:test';
import assert from 'node:assert/strict';
import {parseWorldConditions} from '@afterlife/shared';

test('owner time and weather choices are accepted and anything else is rejected',()=>{
 for(const time of['district','live','morning','day','sunset','night'])for(const weather of['district','clear','cloudy','rain'])
  assert.deepEqual(parseWorldConditions({time,weather,extra:1}),{time,weather});
 for(const bad of[null,'rain',{},{time:'noon',weather:'clear'},{time:'day',weather:'snow'}])assert.equal(parseWorldConditions(bad),null);
});
