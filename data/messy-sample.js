/* A caption file of the kind an automatic transcriber hands back:
 * one long line per breath, three lines on screen, half-second cues for whole
 * sentences, and captions that touch each other. Used by the "load a messy
 * auto-transcript" button so the checker can be seen doing its job. */
window.MESSY_SRT = [
  '1', '00:00:00,000 --> 00:00:02,100',
  'so the first thing I want to say about captions is that they are not a transcript they are a reading experience and',
  '',
  '2', '00:00:02,100 --> 00:00:02,600',
  'that distinction matters more than it sounds like it should',
  '',
  '3', '00:00:02,600 --> 00:00:04,800',
  'nobody reads forty characters a second, and nobody reads three lines at once, and',
  '',
  '4', '00:00:04,800 --> 00:00:09,900',
  'yet that is exactly what happens when you take the words a person said and pour them into the timeline without thinking about how they will be read on a phone in a bus',
  '',
  '5', '00:00:09,900 --> 00:00:10,200',
  'so',
  '',
  '6', '00:00:10,200 --> 00:00:12,000',
  'the fix is mostly arithmetic: how many characters, how many seconds, how much air between captions',
  '',
  '7', '00:00:12,000 --> 00:00:12,900',
  'and where the line breaks go, which people forget about',
  '',
  '8', '00:00:12,900 --> 00:00:18,500',
  'a break in the wrong place turns one sentence into two half sentences, and the eye trips over it every single time, so the break has to land where the speaker would breathe',
  '',
  '9', '00:00:18,500 --> 00:00:19,000',
  'anyway',
  '',
  '10', '00:00:18,800 --> 00:00:21,000',
  'that is the whole argument, and it is why this tool exists in the first place, and it is why the checks run on every caption',
  '',
  '11', '00:00:21,000 --> 00:00:21,400',
  'thanks for listening',
  ''
].join('\n');
