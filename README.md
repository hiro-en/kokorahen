# ここらへん地図

同期 4〜8 人で遊ぶパーティゲーム。TV にホスト画面を映し、各自のスマホをコントローラーにする。
「ラーメン 1 杯、高いと感じるのはいくらから？」「映画館でいちばんいい席は？」のようなお題に全員がタップで答え、みんなの「ここらへん」がそろえば成功。正解のあるお題（意外な数字・いつの話・この人のこと）は、みんなの中心が正解の近くなら成功。お題は [QUESTIONS.md](QUESTIONS.md) に分類ごとに並べてある。

**公開している URL：https://hiro-en.github.io/kokorahen/**（PC でここを開いて「部屋を作る」）

サーバーは要らない。このフォルダの中身（静的ファイルだけ）を置けば動く。

## 当日の遊び方

1. **全員が同じ Wi-Fi につなぐ**（これがいちばん安定する。TV につなぐ PC も同じ Wi-Fi に）
2. PC のブラウザ（Chrome か Edge）で公開した URL を開き、「部屋を作る」を押す。ロビーの「全画面にする」（または F キー）で全画面にする
3. TV に出た QR コードを各自の iPhone のカメラで読み取り、名前を入れて「参加する」
4. 全員そろったら TV の「はじめる」（またはスペースキー）
5. 公開のあとは「次へ」（またはスペースキー）で次の問題へ

- 1 ゲーム 10 問。7 問以上成功でチームの勝ち
- スマホの画面が消えたり通信が切れたりしても、開き直せば同じ人として自動で戻る
- TV の画面を読み込み直しても、同じ部屋・同じ問題から続く
- 音は、TV 側で一度クリックかキーを押すと鳴るようになる。予想とタップの時間には BGM が流れる（M キーで切る／戻す）
- スマホの上の「名前を変える」を押すと、参加したあとでも名前を変えられる
- 公開のはじめに「いちばんズレると思われていたのは」の票数が出る。表彰のあとは「ランキング発表へ」で、集めた票・外れた回数・予想を当てた回数の順位が出る
- 「はじめる」を押すと、まず 60 秒のお題の募集がある。各自がスマホでお題と両端のラベルを書くと、その回に必ず出る（だれのお題かも出る）。だれも書かなければそのまま始まる。全員が書くか、TV の「しめきって始める」（スペースキー）で先に進む。秒数は設定で変えられ、0 にすると募集しない
- 社内ネタのお題は、ロビーの「お題の追加と設定」に 1 行 1 問で書く
  例：`部長の機嫌がいいのは何時ごろ？|9:00|18:00`
- 問題の数、制限時間、許容範囲（横棒は中心から ±10%、図は高さの 12% が初期値）、出すお題の分類も同じ画面で変えられる
- 途中でやめるときは、TV の左下の「ロビーに戻る」を 2 回押す

### 1 人で試すとき（ボット）

ロビーの右下にある「ボットを足す」を押すと、自動で予想とタップをするボットが 1 体ずつ入る（最大 8 人まで。「外す」で消せる）。ボットは TV の画面の中だけで動くので、スマホがなくても最後まで進められる。自分のスマホ 1 台とボットを混ぜて遊ぶこともできる。

### うまくつながらないとき

- スマホに「部屋が見つかりません」と出る：TV の 4 文字のコードと合っているか確かめる
- 「つなぎ直しています」が消えない：スマホと PC が同じ Wi-Fi か確かめる。会社やホテルの Wi-Fi は端末どうしの通信を止めていることがある。その場合は誰かのスマホのテザリングに全員でつなぐ
- それでもだめなら、TV 側のページを読み込み直す（部屋コードも進み具合もそのまま残る）

## GitHub Pages に公開する手順

いまは https://github.com/hiro-en/kokorahen （Public）の `main` ブランチをそのまま公開している。ファイルを直したら、このリポジトリに push すると 1〜2 分で反映される。以下は、別の場所に公開し直すときの手順。

GitHub Pages は https で配られるので、iPhone の Safari でもそのまま動く。無料のアカウントでは、公開するリポジトリは Public にする必要がある。

### ブラウザだけでやる場合

1. GitHub で新しいリポジトリを作る（例：`kokorahen`、Public）
2. 「uploading an existing file」から、この `kokorahen` フォルダの**中身**（`index.html`、`css`、`js`、`vendor`、`README.md`）をドラッグして入れ、Commit する
3. リポジトリの Settings → Pages を開き、Source を「Deploy from a branch」、Branch を `main` の `/ (root)` にして Save
4. 1〜2 分待つと `https://<ユーザー名>.github.io/kokorahen/` で開ける。この URL を PC で開く

### コマンドでやる場合（GitHub CLI を使う）

```powershell
cd D:\ゲーム作成_Claude\kokorahen
git init -b main
git add index.html css js vendor README.md
git commit -m "ここらへん地図"
gh repo create kokorahen --public --source . --push
gh api -X POST repos/{owner}/kokorahen/pages -f "source[branch]=main" -f "source[path]=/"
```

Netlify に置くなら、[Netlify Drop](https://app.netlify.com/drop) にこのフォルダをドラッグするだけでよい。

## 仕組み

- 通信は [PeerJS](https://peerjs.com/)（WebRTC）。最初の橋渡しだけ PeerJS の無料公開サーバーを使い、そのあとは TV とスマホが直接やり取りする
- TV 側が `kokora-XXXX`（XXXX が部屋コード）という ID で待ち受け、スマホがそこへつなぐ。PeerJS の ID には日本語が使えないので、ID は半角にしている
- ゲームの状態は TV 側がすべて持つ。変化があるたびに、状態をまるごとスマホ全員へ送る
- スマホはプレイヤー ID と名前を localStorage に保存し、切れたら同じ ID で入り直す
- 左右どちらにもある場所（二の腕・脇腹・こめかみ・すね・肩）は、左右を重ねてから中心と距離を計算する。右腕と左腕に分かれても失敗にならない
- タップしなかった人は、その問題の判定から外す

| ファイル | 役割 |
| --- | --- |
| `index.html` | 入口。URL を見て最初の画面・TV・スマホを切り替える |
| `js/common.js` | お題の一覧、お題の絵、共通の道具 |
| `js/host.js` | TV 側（進行・集計・公開の演出） |
| `js/phone.js` | スマホ側（参加・投票・タップ・再接続） |
| `js/sfx.js` | 効果音（Web Audio で合成）と BGM の再生 |
| `audio/think.mp3` | 考える時間の BGM。別の曲にしたいときは、同じ名前の mp3 に置きかえる |
| `vendor/` | PeerJS 1.5.5 と QR コード生成（qrcode-generator 1.5.2）。どちらも MIT ライセンス |

## テスト

遊ぶだけなら不要。Node.js が要る。

```powershell
npx peer --port 9000
```

別の窓で：

```powershell
npm install --no-save playwright-core
node test/playtest.cjs
node test/bottest.cjs   # ボット 4 体だけで 3 問を通すテスト
```

TV 1 枚とスマホ 4 枚（iPhone 13 の画面サイズ）を開き、ロビー → 3 問 → 表彰まで自動で遊ぶ。途中でスマホ 1 枚と TV を読み込み直し、同じプレイヤーとして戻れることも確かめる。スクリーンショットは `test/shots/` に出る。ブラウザは PC に入っている Edge を使う（Chrome にするなら環境変数 `CHANNEL=chrome`）。`PEER=public` を付けると、本番と同じ PeerJS の公開サーバーで試す。

手で試すときは、URL に `?peerhost=localhost&peerport=9000` を付けるとローカルの PeerJS サーバーにつなぐ。`&n=3&pt=6&tt=6` で問題の数と制限時間（予想・タップ）を短くできる。`&cats=border,seat` のように書くと、出す分類をしぼれる（border / spectrum / person / number / year / seat）。

## 使っている曲

- BGM：「Sneaky Snitch」Kevin MacLeod (incompetech.com)
  Licensed under Creative Commons: By Attribution 4.0 License
  http://creativecommons.org/licenses/by/4.0/

お題の一覧は `node test/make-questions.cjs .` で `QUESTIONS.md` に書き出せる。
