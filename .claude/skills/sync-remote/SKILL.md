---
name: sync-remote
description: 檢查使用者自己 GitHub fork（origin）上的所有分支和進度，把本機這個專案同步到跟雲端一致：新分支建立到本地、落後的快轉、分岔或有衝突時先預測衝突再請使用者決定。使用者打 /sync-remote、或問「本地跟 GitHub 同步了嗎」時使用。
disable-model-invocation: true
---

# 把 GitHub 上的分支同步到本機

Remote 設定：
- `origin` = 使用者的 fork `https://github.com/WilliamTsai1227/rakazo.git`：**這個 skill 同步的對象**
- `upstream` = 原作者 `https://github.com/elie222/rakazo.git`：只 fetch。它有上千個分支，不在本地建分支；要把原作者的更新併進來請用 `/sync-upstream`

這個 skill **只拉不推**：不 push、不 force、不 reset、不刪分支。用繁體中文回報。

## 1. 確認狀態

```bash
git remote -v
git branch --show-current
git status --short
```

- `origin` 不是上面的網址：停下來問使用者。
- 記下目前所在的分支，最後要切回來。
- 有正在進行的 rebase / merge / cherry-pick（`git status` 會寫）：停下來告訴使用者，不要繼續。
- 工作區有未 commit 的改動：不用問，第 4 步只在需要切換或更新**目前分支**時才 `git stash push -u -m "sync-remote <時間>"`，結束時 `git stash pop`。

## 2. 抓雲端最新狀態

```bash
git fetch origin --prune
git fetch upstream --prune --quiet
```

## 3. 盤點每個 origin 分支

對 `git for-each-ref --format='%(refname:short)' refs/remotes/origin | grep -v '^origin/HEAD$' | grep -v '^origin$'` 的每個 `origin/<b>`：

| 本地狀況 | 判斷方式 | 分類 |
|---|---|---|
| 本地沒有 `<b>` | `git show-ref --verify --quiet refs/heads/<b>` 失敗 | **新分支** |
| 一樣 | `git rev-list --left-right --count <b>...origin/<b>` = `0 0` | **已同步** |
| 本地落後 | `0 N` | **可快轉** |
| 本地領先 | `N 0` | **本地有沒推的 commit** |
| 兩邊都有新 commit | `N M` | **分岔** |

另外檢查：
- 本地分支追蹤的遠端已不存在（`git branch -vv` 顯示 `[origin/<b>: gone]`）：**雲端已刪除**。
- 本地分支沒有設定追蹤，但 origin 有同名分支：先 `git branch --set-upstream-to=origin/<b> <b>` 再照上表分類。

先把整張表用表格回報給使用者（分支、分類、本地領先/落後幾個 commit），再做第 4 步。

## 4. 同步

**新分支**：
```bash
git branch --track <b> origin/<b>
```

**可快轉**：
- 不是目前分支：`git fetch . origin/<b>:<b>`（只會快轉，不會產生 merge）。
- 是目前分支：有未 commit 改動先 stash，然後 `git merge --ff-only origin/<b>`，再 `git stash pop`。

**本地領先**：不動。告訴使用者有幾個 commit 還沒推，列出 `git log --oneline origin/<b>..<b>`，建議用 `/commit-push` 推。

**雲端已刪除**：不刪。列出來，說明本地還有沒有雲端沒有的 commit，問使用者要不要刪（`git branch -d <b>`；有未推 commit 時 `-d` 會拒絕，要刪必須使用者明確同意才用 `-D`）。

**分岔**：不要自己合併。先預測會不會衝突（不會改動任何檔案）：
```bash
git merge-tree --write-tree --name-only <b> origin/<b>
```
- exit code 0：可以乾淨合併。
- exit code 1：有衝突，輸出第一行之後列的是衝突檔案。

接著列出兩邊各自的 commit：
```bash
git log --oneline origin/<b>..<b>   # 只在本地
git log --oneline <b>..origin/<b>   # 只在雲端
```
用 AskUserQuestion 讓使用者選，一次問一個分支：
1. **Rebase 到雲端版本（推薦，歷史保持一直線）**：`git rebase origin/<b>`
2. **Merge 雲端版本**：`git merge origin/<b>`
3. **以雲端為準，丟掉本地的 commit**：先 `git branch backup/<b>-<日期> <b>` 備份，再 `git reset --hard origin/<b>`
4. **先不處理**

選 1 或 2 而且有衝突時：
- 列出衝突檔案（`git diff --name-only --diff-filter=U`），逐一讀衝突區塊，用白話說明本地版和雲端版各改了什麼、建議保留哪邊或怎麼合併。
- 使用者同意後才改檔案，然後 `git add <檔案>` + `git rebase --continue`（或 `git commit --no-edit`）。
- 使用者想放棄：`git rebase --abort` / `git merge --abort`，分支會回到原本的樣子。
- 完成後提醒：本地現在領先雲端，要用 `/commit-push` 推上去。Rebase 過的分支推的時候要 `--force-with-lease`。

## 5. 還原和回報

1. 切回第 1 步記下的分支。
2. 有 stash 就 `git stash pop`。pop 有衝突時：stash 不會被刪掉，列出衝突檔案、說明怎麼解，解完後 `git stash drop`。不要自己丟掉 stash。
3. 最後再跑一次 `git branch -vv`，用表格回報每個分支同步後的狀態。
4. 補充 `main` 跟原作者差幾個 commit：`git rev-list --count main..upstream/main`。大於 0 就提醒可以跑 `/sync-upstream`。
5. 拉下來的 commit 有改到 `infra/`、`Dockerfile`、`package.json` 或 `pnpm-lock.yaml`：提醒要重新 build 才會生效（指令見 `/sync-upstream` 第 6 步），問使用者要不要現在 build。

## 絕對不要做

- `git push`（任何形式）：這個 skill 只負責拉。
- 沒問過使用者就 `git reset --hard`、`git branch -D`、`git stash drop`、`git checkout -- <檔案>`、`git clean`。
- 幫 upstream 的分支建立本地分支。
- `docker compose ... down -v`、`docker volume rm`、`colima delete`。
