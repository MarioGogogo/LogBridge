// 模拟已加载的旧版依赖，只有原价格式化方法。
export const pricePlugin = {
  formatPrice(amount: number) {
    return amount.toFixed(2);
  }
};
