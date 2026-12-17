import { pricePlugin } from './pricePlugin';

// 故意违反调用约定，让浏览器抛出真实异常，交给 Vue 或全局监听器上报。
function renderDiscount() {
  // @ts-expect-error 旧版插件没有这个方法
  return pricePlugin.formatDiscount(199);
}

function renderOrderNumber() {
  // @ts-expect-error 模拟忘记从工具模块导入自定义方法
  return formatOrderNumber(1024);
}

function getOrderItems(value: null | undefined): string[] | null | undefined {
  return value;
}

function renderItemCount(value: null | undefined) {
  const items = getOrderItems(value);
  return items!.length;
}

function renderCustomer() {
  // @ts-expect-error 模拟引用未声明的变量
  return currentCustomer.name;
}

export const errorCases = [
  { label: '依赖缺少方法', detail: '旧版 pricePlugin 没有 formatDiscount 方法', run: renderDiscount },
  { label: '漏导入自定义方法', detail: '未导入 formatOrderNumber 就调用', run: renderOrderNumber },
  { label: 'null.length', detail: 'getOrderItems 返回 null，读取商品数量失败', run: () => renderItemCount(null) },
  { label: 'undefined.length', detail: 'getOrderItems 返回 undefined，读取商品数量失败', run: () => renderItemCount(undefined) },
  { label: '变量未声明', detail: '读取未声明的 currentCustomer 变量', run: renderCustomer },
  {
    label: '全局脚本异常',
    detail: '定时器回调抛错，由 window.error 捕获',
    run() {
      setTimeout(function refreshCart() {
        throw new Error('购物车刷新失败，缺少店铺 ID');
      }, 0);
    }
  },
  {
    label: 'Promise 未处理',
    detail: '异步任务未处理拒绝，由 unhandledrejection 捕获',
    run() {
      // 不返回 Promise，避免 Vue 接管该拒绝。
      void Promise.reject(new Error('订单同步失败，离线队列已满'));
    }
  }
];
