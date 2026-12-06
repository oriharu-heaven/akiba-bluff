// カードの種類。名前・色・マークはここだけ変えれば全体に反映される。
// テーマ: アキバスクールの「メンバーステッカー交換会」。
// 同じステッカーが4枚たまるとバインダーがあふれて負け。
export const CARD_TYPES = [
  { id: "banji",   name: "ばんじー", mark: "ば",   color: "#ff7aa8" },
  { id: "gahaku",  name: "がはく",   mark: "が",   color: "#7ec8e3" },
  { id: "miko",    name: "みこちゃん", mark: "み", color: "#ffb347" },
  { id: "inobe",   name: "いのべえ", mark: "い",   color: "#4db6ac" },
  { id: "nennen",  name: "ねんねん", mark: "ね",   color: "#b39ddb" },
  { id: "syon",    name: "ショーン", mark: "ショ", color: "#e57373" },
  { id: "heaven",  name: "へぶん",   mark: "へ",   color: "#81c784" },
  { id: "shimato", name: "しまとー", mark: "しま", color: "#ffe066" },
];
export const COPIES_PER_TYPE = 8;
export const TYPES_PER_GAME = 6; // 毎回8人のうち6人ぶんのステッカーで遊ぶ（選択肢を少なくする）
export const LOSE_AT = 4; // 同じ種類がこの枚数そろったら負け
export const GAME_TITLE = "アキバ・パス！";
export const typeById = (id) => CARD_TYPES.find((t) => t.id === id);
