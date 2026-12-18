export interface SampleArticle {
  id: string;
  label: string;
  title: string;
  board: string;
  text: string;
}

export const SAMPLE_ARTICLES: SampleArticle[] = [
  {
    id: 'workday',
    label: '社畜崩潰日誌',
    title: '[心情] 禮拜五下午五點半被改需求...',
    board: 'Salary',
    text: `今天原本以為準時下班穩了，早上把所有測試都跑完，心情超好！
結果五點二十五分的時候，客戶突然說整頁顏色跟流程都要大改。
然後
工程師整個在位置上靈魂出竅，真的快崩潰了！
請問這種狀況到底誰受得了啦？我現在只想回家蓋被子睡覺。`,
  },
  {
    id: 'wretch-love',
    label: '無名戀愛日記',
    title: '[灑花] 今天在捷運站遇到暗戀的人',
    board: 'Boy-Girl',
    text: `今天出門差點睡過頭，匆匆忙忙趕到捷運站，心裡超緊張！
沒想到一抬頭就看到喜歡很久的他站在對面，還對我笑了一下，整個人瞬間臉紅心跳。
這算不算一種小確幸呀？希望明天也能這麼幸運！
不好意思跟朋友炫耀太久，只好偷偷寫在這裡紀念一下。`,
  },
  {
    id: 'shopping',
    label: '網購踩雷吐槽',
    title: '[抱怨] 等了三個禮拜的包裹終於來了',
    board: 'e-shopping',
    text: `等了整整三個禮拜，今天終於收到期待已久的限時特賣包裹！
滿心歡喜打開紙箱，結果裡面寄來的尺寸跟顏色完全不對。
但是
客服只回了一句「很抱歉幫您登記補寄」就沒下文了，真的有夠傻眼！
花錢買罪受就算了，還要自己扛去超商退貨，氣到差點翻桌。`,
  },
];
