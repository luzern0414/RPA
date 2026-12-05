import {appendTagsToDescription} from './auto-publish-payload.js';

function topicLine(input) {
  const text = Array.isArray(input) ? input.filter(tag => typeof tag === 'string').join(' ') : input;
  return appendTagsToDescription('', typeof text === 'string' ? text.replaceAll('＃', '#') : '');
}

window.DealerCreatorPayload = Object.freeze({topicLine});
