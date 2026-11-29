# Rakazo 本機運行 SOP（Colima）

本文件只適用這台 Mac：Docker 執行環境是 **Colima**，不是 Docker Desktop。
所有指令都在 `rakazo/` 專案根目錄執行。

## 1. 為什麼要多一個 `docker-compose.colima.yml`

Colima 掛載 macOS 資料夾時不支援 `chown`，官方 compose 檔裡的 `./data` bind mount
會在啟動時報錯：

```
chown: /data: Permission denied
```

所以根目錄多了 `docker-compose.colima.yml`，把 `/data` 改存在 Docker named volume
`rakazo-data`。專案原本的檔案都沒有改動。

代價：bot 的資料存在 Colima 的 VM 裡，不在 Finder 看得到的地方。
要拿出來請看第 5 節「備份」。

## 2. 設定指令別名

每次都要同時帶上 `.env`、官方 compose 檔和 Colima 覆寫檔，所以先設一個 alias：

```bash
alias rkz='docker compose --env-file .env -f infra/compose/docker-compose.yml -f docker-compose.colima.yml'
```

要永久生效，就把這行加到 `~/.zshrc`，再執行 `source ~/.zshrc`。

## 3. 日常操作

| 要做的事 | 指令 |
|---|---|
| 確認 Colima 有在跑 | `colima status`（沒在跑就執行 `colima start`） |
| 啟動 | `rkz up -d` |
| 停止（資料會保留） | `rkz down` |
| 看每個服務的狀態 | `rkz ps -a` |
| 看 log | `rkz logs -f api`（可以換成 `worker`、`supervisor`、`web`） |
| 健康檢查 | `curl -s http://127.0.0.1:3100/internal/health` |
| 打開網頁 | http://127.0.0.1:5173 |

健康檢查正常的話，回應裡會有 `"ok":true`、`"sandbox":"docker"` 和 `"degraded":false`。

`rkz ps -a` 裡，`computer`、`data-init`、`migrate` 顯示 `Exited (0)` 是正常的，
它們是跑完就結束的初始化步驟。

> ⚠️ **不要執行 `rkz down -v`。** `-v` 會刪掉所有 volume，包括資料庫和 bot 資料，無法復原。

## 4. 更新到新版本

```bash
git pull
rkz up -d --build
```

資料庫 migration 會在啟動時自動執行。更新前建議先備份（第 5 節）。

## 5. 備份

資料放在這兩個 volume：

- `compose_postgres`：資料庫（帳號、bot、聊天紀錄）
- `compose_rakazo-data`：bot 的工作區和檔案

備份到 `~/rakazo-backups`：

```bash
mkdir -p ~/rakazo-backups
rkz down
for v in compose_postgres compose_rakazo-data; do
  docker run --rm -v $v:/src -v ~/rakazo-backups:/dst busybox \
    tar czf /dst/$v-$(date +%Y%m%d).tgz -C /src .
done
rkz up -d
```

> 注意：`.env` 裡的 `ENCRYPTION_KEY` 用來加密資料庫裡的內容。**`.env` 也要另外備份**，
> 而且要放在安全的地方，不然備份的資料庫解不開。

## 6. 安全注意事項

- **Bot 電腦可以存取你的內網。** supervisor 會出現 `computer egress is open` 的警告，意思是
  bot 的電腦除了能上網，也能連到你的區域網路和這台 Mac。只在本機自己用沒什麼問題，
  不要讓不信任的人使用你的 bot。
- 網頁只綁定 `127.0.0.1`，同一個網路的其他電腦連不進來。除非你清楚後果，不要把
  `.env` 裡的 `RAKAZO_WEB_BIND` 改成 `0.0.0.0`。
- `.env` 裡有密碼和密鑰，已經被 `.gitignore` 排除。不要 commit 它，也不要傳給別人。

## 7. 資源不夠時

Colima 目前的設定是 2 顆 CPU、6GB 記憶體。主程式加上一台 bot 電腦（預設 2GB）就差不多滿了。
如果覺得卡，可以加大：

```bash
rkz down
colima stop
colima start --cpu 4 --memory 10
rkz up -d
```

也可以在 `.env` 裡調整每台 bot 電腦的上限：

```
RAKAZO_COMPUTER_MEMORY=2g
RAKAZO_COMPUTER_CPUS=2
```

## 8. 常見問題

| 狀況 | 處理方式 |
|---|---|
| `Cannot connect to the Docker daemon` | 執行 `colima start` |
| `data-init` 出現 `chown: /data: Permission denied` | 啟動時少帶了 `-f docker-compose.colima.yml`，改用 `rkz` 啟動 |
| 網頁打不開 | 先跑 `rkz ps -a` 找出哪個服務掛了，再用 `rkz logs <服務名稱>` 看原因 |
| Build 很慢或出現 npm 逾時警告 | 網路慢造成的，pnpm 會自動重試，通常等一下就好 |
