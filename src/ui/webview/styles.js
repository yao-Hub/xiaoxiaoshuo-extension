const WEBVIEW_STYLES = String.raw`
    :root {
      color-scheme: light dark;
      --border: color-mix(in srgb, var(--vscode-foreground) 16%, transparent);
      --reader-bg: var(--vscode-editor-background);
      --reader-fg: var(--vscode-editor-foreground);
      --muted: color-mix(in srgb, var(--vscode-foreground) 66%, transparent);
      --surface: var(--vscode-sideBar-background);
      --button-bg: var(--vscode-button-secondaryBackground);
      --button-fg: var(--vscode-button-secondaryForeground);
      --link: var(--vscode-textLink-foreground);
    }

    * { box-sizing: border-box; }

    body {
      min-width: 320px;
      height: 100vh;
      margin: 0;
      overflow: hidden;
      color: var(--reader-fg);
      background: var(--reader-bg);
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
    }

    .app {
      position: relative;
      display: grid;
      grid-template-rows: auto minmax(0, 1fr) auto;
      height: 100vh;
    }

    .toolbar {
      display: flex;
      flex-wrap: nowrap;
      gap: 8px;
      align-items: center;
      padding: 8px;
      border-bottom: 1px solid var(--border);
      background: var(--surface);
    }

    .address-group {
      display: flex;
      flex: 1;
      gap: 6px;
      align-items: center;
      min-width: 0;
    }

    .address {
      flex: 1;
      width: 100%;
      min-width: 0;
      height: 30px;
      padding: 0 10px;
      color: var(--vscode-input-foreground);
      background: var(--vscode-input-background);
      border: 1px solid var(--vscode-input-border, var(--border));
      border-radius: 4px;
      outline: none;
      font-family: var(--vscode-font-family);
    }

    .address:focus {
      border-color: var(--vscode-focusBorder);
    }

    .button {
      flex: 0 0 auto;
      min-width: 34px;
      height: 30px;
      padding: 0 10px;
      color: var(--button-fg);
      background: var(--button-bg);
      border: 1px solid transparent;
      border-radius: 4px;
      cursor: pointer;
      font: inherit;
      white-space: nowrap;
    }

    .button:hover {
      background: var(--vscode-toolbar-hoverBackground);
    }

    .button:disabled {
      cursor: not-allowed;
      opacity: 0.45;
    }

    .button:focus-visible {
      outline: 1px solid var(--vscode-focusBorder);
      outline-offset: 2px;
    }

    .icon-button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 34px;
      padding: 0;
    }

    .toolbar-icon {
      width: 16px;
      height: 16px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.8;
      stroke-linecap: round;
      stroke-linejoin: round;
    }

    .account-button {
      position: relative;
    }

    .account-status-dot {
      position: absolute;
      right: 4px;
      bottom: 4px;
      display: none;
      width: 6px;
      height: 6px;
      background: var(--vscode-testing-iconPassed, #3fb950);
      border: 1px solid var(--surface);
      border-radius: 50%;
    }

    .account-button.is-authenticated .account-status-dot {
      display: block;
    }

    .search-suggestions {
      position: absolute;
      top: 47px;
      right: 8px;
      left: 8px;
      z-index: 20;
      max-height: min(360px, 60vh);
      overflow: auto;
      padding: 6px;
      color: var(--reader-fg);
      background: var(--vscode-dropdown-background);
      border: 1px solid var(--vscode-dropdown-border, var(--border));
      border-radius: 5px;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
    }

    #searchSuggestionsHost {
      display: contents;
    }

    .loading-progress {
      position: absolute;
      top: 47px;
      right: 0;
      left: 0;
      z-index: 30;
      height: 3px;
      overflow: hidden;
      background: color-mix(in srgb, var(--vscode-progressBar-background) 18%, transparent);
    }

    .loading-progress-bar {
      width: 3%;
      height: 100%;
      background: var(--vscode-progressBar-background);
      transition: width 160ms ease-out;
    }

    .search-suggestions[hidden] {
      display: none;
    }

    .suggestions-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 4px 6px 7px;
      color: var(--muted);
      font-size: 0.8rem;
      font-weight: 650;
    }

    .suggestions-clear,
    .suggestion-query,
    .suggestion-remove {
      color: var(--reader-fg);
      background: transparent;
      border: 0;
      cursor: pointer;
      font: inherit;
    }

    .suggestions-clear {
      padding: 2px 4px;
      color: var(--link);
      font-size: 0.78rem;
      font-weight: 400;
    }

    .suggestion-row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 28px;
      align-items: center;
      border-radius: 4px;
    }

    .suggestion-row:hover {
      background: var(--vscode-list-hoverBackground);
    }

    .suggestion-query {
      min-width: 0;
      padding: 7px 8px;
      text-align: left;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .suggestion-remove {
      width: 28px;
      height: 28px;
      color: var(--muted);
      font-size: 16px;
    }

    .suggestion-remove:hover {
      color: var(--reader-fg);
    }

    .suggestions-empty {
      padding: 10px 8px;
      color: var(--muted);
      font-size: 0.84rem;
    }

    .reader-shell {
      min-height: 0;
      overflow: auto;
      overflow-x: hidden;
      scrollbar-gutter: stable;
    }

    .chapter-view,
    .catalog-unavailable-view,
    .bookshelf-view,
    .list-view,
    .search-view,
    .history-view,
    .account-view {
      width: min(960px, calc(100% - 24px));
      margin: 0 auto;
      padding: 28px 0 56px;
    }

    .account-view {
      width: min(520px, calc(100% - 24px));
      padding-top: 42px;
    }

    h1 {
      margin: 0 0 8px;
      color: var(--reader-fg);
      font-size: 1.55rem;
      font-weight: 650;
      line-height: 1.35;
      letter-spacing: 0;
    }

    .chapter-title-row {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 8px;
    }

    .chapter-title-row h1 {
      flex: 1;
      margin: 0;
    }

    .chapter-actions {
      display: flex;
      flex: 0 0 auto;
      gap: 6px;
      align-items: center;
    }

    .chapter-shelf-button {
      margin-top: 2px;
    }

    .source {
      margin: 0 0 28px;
      color: var(--muted);
      font-size: 0.86rem;
      overflow-wrap: anywhere;
    }

    .content {
      font-family: "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", var(--vscode-font-family);
      font-size: var(--novel-font-size, 18px);
      line-height: 1.9;
      letter-spacing: 0;
    }

    .content p {
      margin: 0 0 1.05em;
      text-indent: 2em;
    }

    .content .content-unavailable {
      color: var(--vscode-descriptionForeground);
      font-style: italic;
      text-indent: 0;
    }

    .chapter-nav {
      display: flex;
      gap: 10px;
      justify-content: center;
      margin-top: 34px;
    }

    .chapter-nav-top {
      margin-top: 0;
      margin-bottom: 26px;
    }

    .chapter-title-row + .chapter-nav-top {
      margin-top: 18px;
    }

    .search-summary {
      margin: 8px 0 24px;
      color: var(--muted);
    }

    .search-results-flat {
      margin-top: 22px;
      border: 1px solid var(--border);
      border-radius: 6px;
      overflow: hidden;
    }

    .search-row {
      padding: 8px 10px;
      border-bottom: 1px solid var(--border);
    }

    .search-row:last-child {
      border-bottom: 0;
    }

    .search-link {
      width: 100%;
      min-width: 0;
      padding: 4px 2px;
      color: var(--link);
      background: transparent;
      border: 0;
      text-align: left;
      cursor: pointer;
      font: inherit;
    }

    .search-link:hover {
      background: var(--vscode-list-hoverBackground);
    }

    .search-title,
    .search-meta {
      display: block;
      overflow-wrap: anywhere;
    }

    .search-meta,
    .search-empty {
      margin-top: 2px;
      color: var(--muted);
      font-size: 0.84rem;
    }

    .search-empty {
      padding: 12px;
    }

    .history-panel {
      max-height: min(360px, 52vh);
      overflow: auto;
      padding: 8px;
      border-bottom: 1px solid var(--border);
      background: var(--surface);
    }

    .history-panel[hidden] {
      display: none;
    }

    .history-link {
      display: block;
      width: 100%;
      padding: 8px;
      color: var(--reader-fg);
      background: transparent;
      border: 0;
      border-radius: 4px;
      text-align: left;
      cursor: pointer;
      font: inherit;
    }

    .history-link:hover {
      background: var(--vscode-toolbar-hoverBackground);
    }

    .history-title,
    .history-meta {
      display: block;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .history-meta,
    .history-empty {
      color: var(--muted);
      font-size: 0.84rem;
    }

    .history-empty {
      padding: 8px;
    }

    .history-heading {
      padding: 8px;
      color: var(--muted);
      font-size: 0.78rem;
      font-weight: 650;
      letter-spacing: 0.04em;
    }

    .search-history-list {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      padding: 0 8px 10px;
    }

    .search-history-link {
      padding: 4px 9px;
      color: var(--link);
      background: var(--button-bg);
      border: 1px solid var(--border);
      border-radius: 999px;
      cursor: pointer;
      font: inherit;
    }

    .search-history-link:hover {
      background: var(--vscode-toolbar-hoverBackground);
    }

    .bookshelf-view h1 {
      margin: 0;
    }

    .bookshelf-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 18px;
    }

    .bookshelf-upload-button {
      flex: 0 0 auto;
      padding: 6px 10px;
      font-size: 0.82rem;
    }

    .local-book-summary {
      margin-bottom: 18px;
    }

    .local-book-summary h1 {
      margin-bottom: 6px;
    }

    .local-book-summary p {
      margin: 0;
      color: var(--muted);
      font-size: 0.82rem;
    }

    .bookshelf-row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 8px;
      align-items: center;
      border-bottom: 1px solid var(--border);
    }

    .bookshelf-row:last-child {
      border-bottom: 0;
    }

    .bookshelf-remove {
      padding: 5px 8px;
      color: var(--muted);
      background: transparent;
      border: 0;
      cursor: pointer;
      font: inherit;
    }

    .bookshelf-remove:hover {
      color: var(--reader-fg);
    }

    .history-section-head h2 {
      margin: 0;
      font-size: 1.05rem;
    }

    .history-section-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 12px;
    }

    .history-head-actions {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .history-sync-button,
    .history-manage-toggle,
    .history-manage-button {
      color: var(--link);
      background: transparent;
      border: 0;
      cursor: pointer;
      font: inherit;
    }

    .history-sync-button {
      padding: 4px 8px;
      color: var(--vscode-button-foreground);
      background: var(--vscode-button-background);
      border-radius: 4px;
      font-size: 0.8rem;
    }

    .history-sync-button:disabled {
      cursor: wait;
      opacity: 0.62;
    }

    .history-manage-toggle {
      padding: 3px 5px;
      font-size: 0.82rem;
    }

    .history-manage-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 12px;
    }

    .history-manage-actions[hidden] {
      display: none;
    }

    .history-manage-button {
      padding: 5px 9px;
      color: var(--reader-fg);
      background: var(--button-bg);
      border: 1px solid var(--border);
      border-radius: 4px;
    }

    .history-manage-button.danger {
      color: var(--vscode-inputValidation-errorForeground);
    }

    .history-page-row {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      align-items: center;
      border-radius: 4px;
    }

    .history-view.is-managing .history-page-row {
      grid-template-columns: auto minmax(0, 1fr);
    }

    .history-page-row:hover {
      background: var(--vscode-toolbar-hoverBackground);
    }

    .history-select-input {
      display: none;
      margin: 0 4px 0 10px;
      accent-color: var(--vscode-focusBorder);
    }

    .history-view.is-managing .history-select-input {
      display: block;
    }

    .history-view.is-managing .history-page-link {
      cursor: default;
    }

    .history-page-link {
      display: block;
      width: 100%;
      padding: 10px;
      color: var(--reader-fg);
      background: transparent;
      border: 0;
      border-radius: 4px;
      text-align: left;
      cursor: pointer;
      font: inherit;
    }

    .history-page-link:hover {
      background: var(--vscode-toolbar-hoverBackground);
    }

    .history-source {
      display: inline-block;
      margin-top: 4px;
      padding: 1px 6px;
      color: var(--muted);
      background: color-mix(in srgb, var(--vscode-foreground) 8%, transparent);
      border-radius: 999px;
      font-size: 0.72rem;
      line-height: 1.45;
    }

    .history-source-cloud {
      color: var(--vscode-textLink-foreground);
      background: color-mix(in srgb, var(--vscode-textLink-foreground) 12%, transparent);
    }

    .history-source-conflict {
      color: var(--vscode-inputValidation-warningForeground);
      background: color-mix(in srgb, var(--vscode-inputValidation-warningForeground) 12%, transparent);
    }

    .history-source-synced {
      color: var(--vscode-testing-iconPassed, #3fb950);
      background: color-mix(in srgb, var(--vscode-testing-iconPassed) 12%, transparent);
    }

    .account-card {
      padding: 26px;
      background: color-mix(in srgb, var(--surface) 82%, var(--reader-bg));
      border: 1px solid var(--border);
      border-radius: 10px;
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.14);
    }

    .account-mark {
      display: grid;
      place-items: center;
      width: 44px;
      height: 44px;
      margin-bottom: 16px;
      color: var(--vscode-button-foreground);
      background: var(--vscode-button-background);
      border-radius: 12px;
      font-size: 1.12rem;
      font-weight: 700;
    }

    .account-mark svg {
      width: 22px;
      height: 22px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.8;
      stroke-linecap: round;
      stroke-linejoin: round;
    }

    .account-card h1 {
      margin-bottom: 6px;
      font-size: 1.32rem;
    }

    .account-lead,
    .account-note {
      margin: 0;
      color: var(--muted);
      font-size: 0.86rem;
      line-height: 1.55;
    }

    .account-notice {
      margin-top: 14px;
      padding: 9px 11px;
      color: var(--reader-fg);
      background: color-mix(in srgb, var(--vscode-focusBorder) 12%, transparent);
      border-left: 3px solid var(--vscode-focusBorder);
      border-radius: 3px;
      font-size: 0.86rem;
    }

    .account-form {
      display: grid;
      gap: 14px;
      margin-top: 20px;
    }

    .account-field {
      display: grid;
      gap: 6px;
      color: var(--reader-fg);
      font-size: 0.86rem;
      font-weight: 600;
    }

    .account-field input {
      width: 100%;
      height: 36px;
      padding: 0 10px;
      color: var(--vscode-input-foreground);
      background: var(--vscode-input-background);
      border: 1px solid var(--vscode-input-border, var(--border));
      border-radius: 4px;
      outline: none;
      font: inherit;
      font-weight: 400;
    }

    .account-field input:focus {
      border-color: var(--vscode-focusBorder);
    }

    .account-form-status {
      min-height: 20px;
      color: var(--muted);
      font-size: 0.84rem;
    }

    .account-form-status.is-error {
      color: var(--vscode-inputValidation-errorForeground);
    }

    .account-primary,
    .account-logout {
      height: 36px;
      padding: 0 14px;
      color: var(--vscode-button-foreground);
      background: var(--vscode-button-background);
      border: 0;
      border-radius: 4px;
      cursor: pointer;
      font: inherit;
      font-weight: 600;
    }

    .account-primary:hover {
      background: var(--vscode-button-hoverBackground);
    }

    .account-primary:disabled {
      cursor: wait;
      opacity: 0.62;
    }

    .account-logout {
      margin-top: 20px;
      color: var(--button-fg);
      background: var(--button-bg);
      border: 1px solid var(--border);
    }

    .account-note {
      margin-top: 16px;
    }

    .account-details {
      display: grid;
      gap: 10px;
      margin: 22px 0 0;
    }

    .account-details div {
      display: grid;
      grid-template-columns: 76px minmax(0, 1fr);
      gap: 10px;
      padding-top: 10px;
      border-top: 1px solid var(--border);
    }

    .account-details dt {
      color: var(--muted);
    }

    .account-details dd {
      margin: 0;
      overflow-wrap: anywhere;
    }

    .toc-section {
      margin-top: 34px;
      padding-top: 24px;
      border-top: 1px solid var(--border);
    }

    .toc-list {
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .toc-item {
      margin: 0;
    }

    .toc-link {
      display: block;
      width: 100%;
      padding: 6px 0;
      color: var(--link);
      background: transparent;
      border: 0;
      text-align: left;
      cursor: pointer;
      font: inherit;
      line-height: 1.45;
      word-break: break-word;
    }

    .toc-link.is-active {
      color: var(--reader-fg);
      font-weight: 650;
    }

    .toc-text {
      cursor: default;
      color: var(--muted);
    }

    .toc-children {
      padding-left: 18px;
      margin-left: 2px;
      border-left: 1px solid var(--border);
    }

    .list-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
    }

    .list-table th,
    .list-table td {
      padding: 10px 12px;
      border-bottom: 1px solid var(--border);
      vertical-align: top;
      text-align: left;
    }

    .list-table th {
      color: var(--muted);
      font-size: 0.84rem;
      font-weight: 600;
    }

    .title-cell {
      width: 100%;
    }

    .item-link {
      padding: 0;
      color: var(--link);
      background: transparent;
      border: 0;
      text-align: left;
      cursor: pointer;
      font: inherit;
      line-height: 1.5;
      word-break: break-word;
    }

    .audiobook-player {
      z-index: 25;
      min-width: 0;
      padding: 9px 10px 10px;
      background: var(--surface);
      border-top: 1px solid var(--border);
      box-shadow: 0 -4px 16px rgba(0, 0, 0, 0.16);
    }

    .audiobook-player[hidden] {
      display: none;
    }

    .audiobook-player-head,
    .audiobook-controls {
      display: flex;
      gap: 8px;
      align-items: center;
    }

    .audiobook-player-head {
      justify-content: space-between;
      min-width: 0;
      margin-bottom: 8px;
    }

    .audiobook-meta {
      display: flex;
      flex: 1;
      flex-wrap: wrap;
      gap: 4px 8px;
      align-items: baseline;
      min-width: 0;
    }

    .audiobook-kicker {
      color: var(--link);
      font-size: 0.78rem;
      font-weight: 650;
    }

    .audiobook-meta strong {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .audiobook-status,
    .audiobook-time,
    .audiobook-option span {
      color: var(--muted);
      font-size: 0.78rem;
    }

    .audiobook-status.is-error {
      color: var(--vscode-inputValidation-errorForeground);
    }

    .audiobook-controls {
      flex-wrap: wrap;
    }

    .audiobook-toggle {
      min-width: 56px;
      font-weight: 600;
    }

    .audiobook-progress-group {
      display: flex;
      flex: 1 1 150px;
      gap: 7px;
      align-items: center;
      min-width: 120px;
    }

    .audiobook-progress-group progress {
      flex: 1;
      min-width: 60px;
      height: 5px;
      overflow: hidden;
      border: 0;
      border-radius: 999px;
      appearance: none;
      background: color-mix(in srgb, var(--vscode-progressBar-background) 22%, transparent);
    }

    .audiobook-progress-group progress::-webkit-progress-bar {
      background: color-mix(in srgb, var(--vscode-progressBar-background) 22%, transparent);
    }

    .audiobook-progress-group progress::-webkit-progress-value {
      background: var(--vscode-progressBar-background);
      transition: width 180ms linear;
    }

    .audiobook-option {
      display: inline-flex;
      gap: 5px;
      align-items: center;
    }

    .audiobook-option select {
      height: 28px;
      max-width: 150px;
      padding: 0 5px;
      color: var(--vscode-dropdown-foreground);
      background: var(--vscode-dropdown-background);
      border: 1px solid var(--vscode-dropdown-border, var(--border));
      border-radius: 3px;
      font: inherit;
    }

    .audiobook-retry[hidden] {
      display: none;
    }

    #audiobookAudio {
      display: none;
    }

    .status {
      padding: 18px 0;
      color: var(--muted);
    }

    .status.error {
      color: var(--vscode-inputValidation-errorForeground);
    }

    .toast {
      position: fixed;
      right: 12px;
      bottom: 12px;
      display: none;
      max-width: min(520px, calc(100vw - 24px));
      padding: 8px 10px;
      color: var(--vscode-inputValidation-errorForeground);
      background: var(--vscode-inputValidation-errorBackground);
      border: 1px solid var(--vscode-inputValidation-errorBorder);
      border-radius: 4px;
      overflow-wrap: anywhere;
    }

    @media (max-width: 720px) {
      .chapter-view,
      .catalog-unavailable-view,
      .bookshelf-view,
      .list-view,
      .search-view,
      .history-view,
      .account-view {
        width: calc(100% - 20px);
        padding-top: 22px;
      }

      .content {
        font-size: var(--novel-font-size, 17px);
      }

      .toc-children {
        padding-left: 12px;
      }
    }

    @media (max-width: 560px) {
      .toolbar {
        gap: 4px;
        padding: 5px;
      }

      .toolbar .button,
      .toolbar .address {
        min-width: 0;
        padding-right: 5px;
        padding-left: 5px;
      }

      .toolbar .icon-button {
        width: 28px;
      }

      #historyToggle,
      #bookshelfToggle {
        padding-right: 7px;
        padding-left: 7px;
      }

      .account-card {
        padding: 20px 16px;
      }

      .search-suggestions {
        top: 85px;
      }

      .loading-progress {
        top: 84px;
      }

      .audiobook-voice-option {
        flex: 1 1 100%;
      }

      .audiobook-voice-option select {
        flex: 1;
        max-width: none;
      }
    }
  `;

module.exports = { WEBVIEW_STYLES };
