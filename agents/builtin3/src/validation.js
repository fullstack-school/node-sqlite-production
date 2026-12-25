const MAX_ITEMS = 100;
const MAX_QUANTITY = 1_000_000;
const EMAIL = /^[^\s@]+@[^\s@]+$/;

const isObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Returns { order } for a valid body, or { errors } listing every problem. */
export function parseOrder(body) {
  if (!isObject(body)) return { errors: ['body must be a JSON object'] };

  const errors = [];
  const { customerEmail, items } = body;

  if (
    typeof customerEmail !== 'string' ||
    customerEmail.length > 254 ||
    !EMAIL.test(customerEmail)
  ) {
    errors.push('customerEmail must be a valid email address');
  }

  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_ITEMS) {
    errors.push(`items must be an array of 1 to ${MAX_ITEMS} items`);
  } else {
    items.forEach((item, i) => {
      if (!isObject(item)) {
        errors.push(`items[${i}] must be an object`);
        return;
      }
      if (!Number.isSafeInteger(item.productId) || item.productId < 1) {
        errors.push(`items[${i}].productId must be a positive integer`);
      }
      if (
        !Number.isInteger(item.quantity) ||
        item.quantity < 1 ||
        item.quantity > MAX_QUANTITY
      ) {
        errors.push(`items[${i}].quantity must be an integer from 1 to ${MAX_QUANTITY}`);
      }
    });
  }

  return errors.length ? { errors } : { order: { customerEmail, items } };
}
