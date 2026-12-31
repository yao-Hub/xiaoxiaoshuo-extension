const vscode = require('vscode');
const { AccountSessionStore } = require('./account/session-store');
const { scheduleExtensionAnalytics } = require('./analytics');
const { NovelReaderSidebarProvider, VIEW_ID } = require('./sidebar/provider');

let sidebarProvider;

function activate(context) {
  const accountSession = new AccountSessionStore(context.secrets, context.globalState);
  const analyticsContext = {
    extension: context.extension,
    globalState: context.globalState,
    accountSession
  };
  scheduleExtensionAnalytics(analyticsContext);
  sidebarProvider = new NovelReaderSidebarProvider(
    context.extensionUri,
    context.globalState,
    analyticsContext,
    context.globalStorageUri
  );

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(VIEW_ID, sidebarProvider, {
      webviewOptions: {
        retainContextWhenHidden: true
      }
    }),
    vscode.commands.registerCommand('xiaoxiaoshuo.open', async () => {
      await sidebarProvider.openPrompt();
    })
  );
}

function deactivate() {
  sidebarProvider?.dispose();
  sidebarProvider = undefined;
}

module.exports = {
  activate,
  deactivate
};
