import { ApiError } from './errors.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL_LENGTH = 254;
const MAX_ITEMS = 100;
const MAX_QUANTITY = 1_000_000;

const invalid = (message) => new ApiError(400, 'invalid_request', message);

/** Validates a POST /orders body. Repeated products are merged into one line. */
export function parseOrder(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw invalid('Body must be a JSON object sent as application/json');
  }
  const { customerEmail, items } = body;

  if (
    typeof customerEmail !== 'string' ||
    customerEmail.length > MAX_EMAIL_LENGTH ||
    !EMAIL.test(customerEmail)
  ) {
    throw invalid('customerEmail must be a valid email address');
  }
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_ITEMS) {
    throw invalid(`items must be an array of 1 to ${MAX_ITEMS} entries`);
  }

  const quantities = new Map();
  items.forEach((item, i) => {
    const { productId, quantity } = item ?? {};
    if (!Number.isSafeInteger(productId) || productId < 1) {
      throw invalid(`items[${i}].productId must be a positive integer`);
    }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      throw invalid(`items[${i}].quantity must be an integer from 1 to ${MAX_QUANTITY}`);
    }
    quantities.set(productId, (quantities.get(productId) ?? 0) + quantity);
  });

  return {
    customerEmail,
    items: Array.from(quantities, ([productId, quantity]) => ({ productId, quantity })),
  };
}
