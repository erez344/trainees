// Public half of the licence signing key (admin/keys/private.pem holds the private half).
// Safe to publish: it can only check keys, not create them.
export const PUBLIC_KEY = 'B5u8NHo8UvpSFiv1GjJpbUX6JfyO3E230XqPSsjU_r0';

// Mixed into device codes before hashing them for status.json (must match admin/block.mjs).
export const LIST_SALT = 'zgacW6aNZyTO1Mpn';
