'use strict';

const fs = require('node:fs');
const path = require('node:path');

module.exports = function preserveInAppBrowserCallback(context) {
  const source = path.join(context.opts.projectRoot, 'platforms', 'android',
    'app', 'src', 'main', 'java', 'org', 'apache', 'cordova', 'inappbrowser', 'InAppBrowser.java');
  if (!fs.existsSync(source)) return;
  const java = fs.readFileSync(source, 'utf8');
  const assignment = '            this.callbackContext = callbackContext;';
  const target = '            final String target = t;';
  const replacement = target + '\n' +
    '            // System browser launches must not replace the embedded browser event callback.\n' +
    '            if (!SYSTEM.equals(target)) {\n' +
    assignment + '\n' +
    '            }';
  if (java.includes(replacement)) return;
  if (java.split(assignment).length !== 2 || java.split(target).length !== 2) {
    throw new Error('The InAppBrowser Android source changed. Review the callback patch.');
  }
  fs.writeFileSync(source, java.replace(assignment + '\n', '').replace(target, replacement));
};
