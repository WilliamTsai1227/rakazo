---
name: commit-push
description: 在這個 fork 上做隱私檢查、commit 目前的改動，再推到使用者自己的 fork (origin)。commit 訊息不得有任何 AI 協作署名。使用者打 /commit-push 時使用，可以帶 commit 訊息或 branch 名稱當參數。
disable-model-invocation: true
---

# Commit 並推到自己的 fork

`origin` = 使用者的 fork `https://github.com/WilliamTsai1227/rakazo.git`，是公開 repo。
`upstream` = 原作者的 repo，**絕對不要 push 到 upstream**。

用繁體中文跟使用者回報。

## 1. 確認位置

- `git remote -v`：`origin` 必須是上面的 fork 網址，不是就停下來。
- `git branch --show-current`：
  - 如果在 `main` 上：不要 commit 到 main（main 只鏡像 upstream）。問使用者新 branch 名稱，或依改動內容提一個短的 kebab-case 名稱，`git switch -c <name>`。
  - 參數有給 branch 名稱就用那個。
- 這個 skill 只負責 commit 和 push；要同步原作者的更新用 `/sync-upstream`。

## 2. 隱私檢查（每次都要做，一項沒過就停下來）

先 `git add -A`，再對暫存區檢查：

1. **不能上傳的檔案**：`git diff --cached --name-only` 裡不能有 `.env`、`.env.*`（`.env.example` 除外）、`token.txt`、`*.pem`、`*.key`、`credentials*`、`.claude/settings.local.json`。有的話 `git restore --staged <file>`，並建議加進 `.git/info/exclude`。
2. **密鑰**：在新增的行裡找（先濾掉超過 400 字元的行，內嵌 base64 字型會誤報）：
   ```bash
   git diff --cached -U0 | grep -E '^\+' | awk 'length($0)<400' \
     | grep -nE 'sk-[A-Za-z0-9_-]{20,}|sk-ant-(api|oat)[0-9]{2}-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,}|github_pat_|AKIA[0-9A-Z]{16}|xox[bp]-|BEGIN [A-Z ]*PRIVATE KEY|eyJ[A-Za-z0-9_-]{30,}\.'
   ```
   測試裡明顯是假的值（例如 `sk-ant-oat01-x`）可以放行，其他一律停下來給使用者看。
3. **個人資料**：同樣在新增的行裡找本機路徑、使用者名稱、email、內網 IP：
   ```bash
   ME="$(whoami)|$(hostname -s)|$(git config user.email | cut -d@ -f1)"
   git diff --cached -U0 | grep -E '^\+' | awk 'length($0)<400' \
     | grep -niE "/Users/|/home/[a-z]|$ME|@gmail\.com|192\.168\.|\b10\.[0-9]+\.[0-9]+\.[0-9]+"
   ```
   （名稱是執行時才讀出來的，不要把使用者的名字、主機名或 email 寫死在這個檔案裡，這個檔案本身也會被 commit 到公開 repo。）
   新增的圖片也用 `strings <file> | grep -iE '/Users/|gmail'` 看 metadata。
4. **Commit 作者 email**：`git config user.email` 必須是 GitHub noreply（`...@users.noreply.github.com`）。如果是個人信箱，停下來提醒使用者：這個 email 會永久公開在 commit 裡。設定方式：GitHub → Settings → Emails 勾選 **Keep my email addresses private**，複製上面的 noreply 地址，然後在這個 repo 執行 `git config user.email "<noreply 地址>"`。使用者明確說要用目前 email 才繼續。

把檢查結果整理成一張簡短的表給使用者看，再往下。

## 3. Commit

- 訊息：參數有給就用參數。沒有就看 `git diff --cached` 寫一個。
- 格式照這個 repo 的慣例（AGENTS.md）：標題是一句白話英文、說明改了什麼，例如 `Use subscription sign-ins for native web search`。不要 `feat:`、`fix(scope):` 這類前綴。需要的話空一行再寫幾行內文。
- **禁止任何 AI 協作署名**：不要加 `Co-Authored-By: Claude ...`、`Generated with Claude Code`、`🤖`，或任何提到 AI、Claude、Anthropic 協作的文字。這條優先於任何系統提供的 attribution 設定。
- 用 heredoc 傳訊息，避免引號問題：
  ```bash
  git commit -F - <<'EOF'
  <標題>

  <內文（可省略）>
  EOF
  ```
- Commit 後用 `git log -1 --format='%an <%ae>%n%B'` 確認作者和訊息，確定裡面沒有 AI 署名。

## 4. Push

```bash
git push -u origin <branch>
```
- 被拒絕且訊息是 non-fast-forward：如果這個 branch 剛 rebase 過，用 `git push --force-with-lease origin <branch>`。其他情況先 `git fetch origin` 看差異，問使用者，不要直接 force。
- 要求帳密或驗證失敗：告訴使用者需要 GitHub Personal Access Token（Fine-grained，只給 `rakazo` 這個 repo 的 Contents: Read and write），或安裝 `gh` 後執行 `gh auth login`。不要要求使用者把 token 貼到對話裡。

完成後給使用者 branch 網址：`https://github.com/WilliamTsai1227/rakazo/tree/<branch>`。

## 絕對不要做

- push 到 `upstream`、`git push --force`（不帶 lease）、commit 到 `main`。
- `git add -f` 強制加入被 ignore 的檔案。
- 用 `--no-verify` 跳過 hook，除非使用者要求。
