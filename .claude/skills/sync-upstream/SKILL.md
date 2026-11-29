---
name: sync-upstream
description: 把原作者 (upstream elie222/rakazo) 的最新版同步進這個 fork：更新 main、推到自己的 fork、把自己的 branch rebase 到最新、需要時重新 build Docker。使用者打 /sync-upstream 時使用。
disable-model-invocation: true
---

# 同步原作者的更新

Remote 設定：
- `upstream` = 原作者 `https://github.com/elie222/rakazo.git`（只拉不推）
- `origin` = 使用者的 fork `https://github.com/WilliamTsai1227/rakazo.git`

原則：`main` 只拿來鏡像 upstream，不放自己的 commit。自己的改動都在其他 branch 上。

用繁體中文跟使用者回報，每一步做完簡短說結果。

## 步驟

1. **確認狀態**
   - `git remote -v`：確認 `upstream` 和 `origin` 都在、指向上面的網址。不對就停下來問使用者。
   - `git status --short`：記下目前所在的 branch。
   - 工作區有未 commit 的改動：先問使用者要 commit（用 /commit-push）還是 `git stash push -u -m "sync-upstream"`。使用者沒同意前不要動。

2. **更新 main**
   ```bash
   git fetch upstream
   git fetch origin
   git switch main
   git merge --ff-only upstream/main
   ```
   - `--ff-only` 失敗代表 `main` 上有不屬於 upstream 的 commit。停下來，列出 `git log --oneline upstream/main..main` 給使用者看，問要怎麼處理（通常是把那些 commit 搬到自己的 branch，再 `git reset --hard upstream/main`）。不要自己 reset。
   - 回報這次拉進了幾個 commit：`git log --oneline ORIG_HEAD..HEAD | wc -l`，列出最新 10 個標題。

3. **推到 fork 的 main**
   ```bash
   git push origin main
   ```

4. **Rebase 自己的 branch**
   - 列出 fork 上的自己 branch：`git branch --format='%(refname:short)' | grep -v '^main$'`。
   - 對每一個（或使用者指定的）branch：
     ```bash
     git switch <branch>
     git rebase main
     ```
   - 有衝突：列出衝突檔案，逐一讀內容、說明兩邊各改了什麼，提出解法給使用者確認後再 `git add` + `git rebase --continue`。看不懂或使用者想放棄時用 `git rebase --abort`，branch 會回到 rebase 前的樣子。
   - 成功後推上去（rebase 改了歷史，所以要 force，但一律用 `--force-with-lease`，不要用 `--force`）：
     ```bash
     git push --force-with-lease origin <branch>
     ```

5. **還原狀態**
   - 切回一開始所在的 branch。
   - 第 1 步有 stash 的話：`git stash pop`，有衝突就告訴使用者。

6. **重新 build（問使用者要不要）**
   upstream 更新後要重新 build 才會生效。資料庫 migration 會在啟動時自動執行。大更新前可以先照 `sop.md` 第 5 節備份。
   ```bash
   colima status || colima start
   docker compose --env-file .env -f infra/compose/docker-compose.yml -f docker-compose.colima.yml up -d --build
   ```
   Build 很久，要用 timeout 600000 或在背景跑。完成後檢查：
   ```bash
   docker compose --env-file .env -f infra/compose/docker-compose.yml -f docker-compose.colima.yml ps -a
   curl -s http://127.0.0.1:3100/internal/health
   ```
   要看到 `"ok":true` 和 `"degraded":false`。`computer`、`data-init`、`migrate` 是 `Exited (0)` 是正常的。

## 絕對不要做

- `docker compose ... down -v`、`docker volume rm`、`colima delete`：會刪掉資料庫和 bot 資料。
- `git push --force`（不帶 lease）、push 到 `upstream`。
- 沒問過使用者就 `git reset --hard`、刪 branch、丟掉 stash。
