'use strict';

const fs = require('node:fs');
const path = require('node:path');

module.exports = function preserveInAppBrowserCallback(context) {
  const directory = path.join(context.opts.projectRoot, 'platforms', 'android',
    'app', 'src', 'main', 'java', 'org', 'apache', 'cordova', 'inappbrowser');
  const source = path.join(directory, 'InAppBrowser.java');
  if (!fs.existsSync(source)) return;
  patchCallback(source);
  patchWhatsAppPopup(path.join(directory, 'InAppChromeClient.java'));
};

function patchCallback(source) {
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
}

function patchWhatsAppPopup(source) {
  const java = fs.readFileSync(source, 'utf8');
  if (java.includes('private boolean openWhatsAppCheckout(')) return;

  const imports = 'import android.annotation.TargetApi;';
  const modernLoad = '                        inAppWebView.loadUrl(request.getUrl().toString());';
  const legacyLoad = '                        inAppWebView.loadUrl(url);';
  const popup = '    /**\n     * The InAppWebBrowser WebView is configured';
  for (const anchor of [imports, modernLoad, legacyLoad, popup]) {
    if (java.split(anchor).length !== 2) {
      throw new Error('The InAppBrowser Android source changed. Review the WhatsApp popup patch.');
    }
  }

  const helper = [
    '    private boolean openWhatsAppCheckout(WebView checkout, Uri url) {',
    '        if (!"https".equals(url.getScheme()) || !"wa.me".equalsIgnoreCase(url.getEncodedAuthority())',
    '                || url.getPath() == null || !url.getPath().matches("/[0-9]+")) {',
    '            return false;',
    '        }',
    '',
    '        Context context = checkout.getContext();',
    '        Intent intent = new Intent(Intent.ACTION_VIEW, url)',
    '                .addCategory(Intent.CATEGORY_BROWSABLE)',
    '                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);',
    '        // Try WhatsApp and WhatsApp Business before handing the link to Android.',
    '        for (String packageName : new String[] {"com.whatsapp", "com.whatsapp.w4b", null}) {',
    '            try {',
    '                context.startActivity(intent.setPackage(packageName));',
    '                return true;',
    '            } catch (ActivityNotFoundException | SecurityException ignored) {',
    '                // Try the next available handler.',
    '            }',
    '        }',
    '',
    '        Toast.makeText(context, "Could not open WhatsApp. Check that WhatsApp or a browser is installed.",',
    '                Toast.LENGTH_LONG).show();',
    '        return true;',
    '    }',
    '',
  ].join('\n');
  fs.writeFileSync(source, java
    .replace(imports, imports + '\nimport android.content.ActivityNotFoundException;\n' +
      'import android.content.Context;\nimport android.content.Intent;\nimport android.net.Uri;\n' +
      'import android.widget.Toast;')
    .replace(popup, helper + '\n' + popup)
    .replace(modernLoad, '                        if (openWhatsAppCheckout(inAppWebView, request.getUrl())) return true;\n' + modernLoad)
    .replace(legacyLoad, '                        if (openWhatsAppCheckout(inAppWebView, Uri.parse(url))) return true;\n' + legacyLoad));
}
