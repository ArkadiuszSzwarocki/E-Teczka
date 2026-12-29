# Security Test Scenarios - Central Accounts Service

## Security Test Suite Coverage

### Authentication & Password Security (12 scenarios)

1. **SQL Injection in Login**
   ```
   POST /login
   email: "' OR '1'='1' --"
   password: "anything"
   Expected: 401 (not logged in)
   ```

2. **Weak Password Validation**
   ```
   POST /register
   email: "user@example.com"
   password: "123"  (too short)
   Expected: 400 (password must be 8+ chars)
   ```

3. **Password Reset Link Expiration**
   ```
   POST /request-password-reset
   POST /reset-password with 90-day-old token
   Expected: 400 (token expired)
   ```

4. **Password Reset Race Condition**
   ```
   User requests password reset 2 times simultaneously
   Expected: Only first reset works, second rejected
   ```

5. **Brute Force Login Protection**
   ```
   POST /login 15 times from same IP with same email
   Expected: 429 Too Many Requests on attempt 11+
   ```

6. **Email Enumeration Prevention**
   ```
   POST /register with existing email → 202 (don't reveal)
   POST /request-password-reset with non-existent email → 202 (don't reveal)
   Expected: Same response regardless of email existence
   ```

7. **Case Insensitive Email Comparison**
   ```
   Register: User@Example.com
   Login: user@example.com
   Expected: 200 (accepted, normalized)
   ```

8. **Session Invalidation on Password Reset**
   ```
   1. Login on Device A, get token_v1
   2. Reset password on Device B
   3. Use token_v1 from Device A
   Expected: 401 (token version mismatch)
   ```

9. **Concurrent Session Handling**
   ```
   Login 3 times from different devices with same account
   Expected: All 3 sessions active until password reset/logout
   ```

10. **Token Expiration**
    ```
    Login, get token with 1-hour expiration
    Wait 61 minutes
    Use old token
    Expected: 401 (token expired)
    ```

11. **Invalid Token Format**
    ```
    GET /me
    Authorization: Bearer invalid-token-format
    Expected: 401 (invalid token)
    ```

12. **Missing Authorization Header**
    ```
    GET /me
    (no Authorization header)
    Expected: 401 (missing auth)
    ```

### Cross-Site Attacks (6 scenarios)

13. **Cross-Site Scripting (XSS) in Account Data**
    ```
    POST /feedback
    description: "<script>alert('xss')</script>"
    Expected: 200 (HTML escaped in response)
    Browser DevTools: Script not executed
    ```

14. **Cross-Site Request Forgery (CSRF) Prevention**
    ```
    From attacker.com, attempt POST to accounts.example.com/logout
    Expected: Blocked (Cloudflare Tunnel + Origin verification)
    ```

15. **Content Security Policy (CSP)**
    ```
    GET /account
    Expected: CSP header present
    Inline scripts: Blocked (nonce required)
    ```

16. **CORS Misconfiguration**
    ```
    From attacker.com, fetch accounts.example.com/public-config
    Expected: Access-Control-Allow-Origin not set (no CORS)
    ```

17. **Referrer Policy**
    ```
    Click link from accounts.example.com to attacker.com
    Expected: Referrer header stripped (strict-origin-when-cross-origin)
    ```

18. **Clickjacking Prevention (X-Frame-Options)**
    ```
    Try to iframe account.example.com from attacker.com
    Expected: iframe blocked (X-Frame-Options: DENY)
    ```

### Input Validation (8 scenarios)

19. **SQL Injection in Email Field**
    ```
    POST /register
    email: "user'; DROP TABLE accounts; --"
    Expected: 400 (invalid email format)
    ```

20. **Buffer Overflow / Large Input**
    ```
    POST /register
    email: (10,000 characters)
    Expected: 400 (too large) or 413 (payload too large)
    ```

21. **Null Byte Injection**
    ```
    POST /reset-password
    token: "valid_token\x00extra"
    Expected: 400 (invalid token format)
    ```

22. **UTF-8 / Unicode Attacks**
    ```
    POST /register
    email: "user@example.com" (with unicode lookalike characters)
    Expected: Rejected or normalized
    ```

23. **XML/JSON Injection**
    ```
    POST /feedback
    description: (malformed JSON)
    Expected: 400 (JSON parse error)
    ```

24. **Command Injection**
    ```
    POST /desktop-download/email
    email: "user@example.com; rm -rf /"
    Expected: Email sent to sanitized address only
    ```

25. **Path Traversal**
    ```
    GET /files/../../admin/
    Expected: 404 or blocked by routing
    ```

26. **Type Confusion**
    ```
    POST /login
    email: 123 (number instead of string)
    password: ["array"]
    Expected: 400 (type validation error)
    ```

### Device & Session Management (6 scenarios)

27. **Revoke Single Device**
    ```
    1. Register Device A and Device B
    2. Revoke Device A
    3. Device A: Use old token
    Expected: Device A still works (single revocation doesn't invalidate token)
    Device B: Still works
    ```

28. **Logout All Devices**
    ```
    1. Register Device A, B, C
    2. POST /devices/logout-all from Device A
    3. All devices: Use old tokens
    Expected: All tokens invalid (token_version incremented)
    ```

29. **Device Registration with Invalid Data**
    ```
    POST /devices
    device_id: "invalid-uuid"
    device_name: (10,000 characters)
    Expected: 400 (validation error)
    ```

30. **Concurrent Device Registration**
    ```
    POST /devices twice simultaneously with same device_id
    Expected: Only one record created (UNIQUE constraint)
    ```

31. **Device List Information Disclosure**
    ```
    Login as User A
    GET /devices
    Expected: Can see own devices only
    GET /devices (impersonate User B)
    Expected: 401 or 403 (cannot access other user's devices)
    ```

32. **Device Fingerprint Spoofing**
    ```
    Modify client-side device_id in localStorage
    Expected: Treated as different device
    ```

### Rate Limiting (5 scenarios)

33. **Email-Based Rate Limit**
    ```
    POST /login 11 times with same email
    Expected: Request 11 returns 429 Too Many Requests
    ```

34. **Different Email, Same IP**
    ```
    POST /login with email1@example.com (10 times)
    POST /login with email2@example.com (10 times)
    Expected: Both succeed (rate limited per email, not IP)
    ```

35. **Rate Limit Reset After Window**
    ```
    POST /login 10 times (hit limit)
    Wait 15 minutes
    POST /login again
    Expected: Succeeds (window reset)
    ```

36. **Authenticated Rate Limiting**
    ```
    GET /entitlements (101 times in 1 hour)
    Expected: Request 101 returns 429
    ```

37. **Rate Limit Bypass Attempts**
    ```
    Try to bypass with X-Forwarded-For header
    Expected: Ignored (rate limit uses CF-Connecting-IP from Cloudflare only)
    ```

### Data Protection (4 scenarios)

38. **Password Not Logged**
    ```
    POST /login with email & password
    Check application logs
    Expected: Password not in logs, only email/result logged
    ```

39. **Sensitive Data in Response**
    ```
    GET /me
    Expected: No password_hash, full token, or secrets in response
    ```

40. **HTTPS Enforcement**
    ```
    Try HTTP: http://accounts.example.com/account
    Expected: Redirected to HTTPS or connection refused
    ```

41. **Encryption at Rest**
    ```
    Query database directly
    Expected: Passwords hashed (scrypt), not plaintext
    ```

### Bot Protection (3 scenarios)

42. **Turnstile Verification Required**
    ```
    POST /register without cf_turnstile_response
    Expected: 400 or required field error
    ```

43. **Invalid Turnstile Token**
    ```
    POST /register with invalid_turnstile_token
    Expected: 403 (bot verification failed)
    ```

44. **Turnstile API Down (Graceful Degradation)**
    ```
    Cloudflare Turnstile API unavailable
    Expected: Fallback to strict rate limiting
    ```

### OAuth Security (5 scenarios)

45. **Invalid Google Token**
    ```
    POST /google
    credential: "invalid_jwt"
    Expected: 401 (token verification failed)
    ```

46. **Expired Google Token**
    ```
    POST /google
    credential: "expired_jwt"
    nonce: "valid_nonce"
    Expected: 401 (token expired)
    ```

47. **Nonce Mismatch**
    ```
    1. GET /google-challenge → nonce_1
    2. POST /google with nonce_2
    Expected: 401 (nonce mismatch)
    ```

48. **CSRF via OAuth Redirect**
    ```
    Craft malicious OAuth redirect to attacker.com
    Expected: Cloudflare Tunnel + callback URL validation prevents
    ```

49. **Account Linking After Compromise**
    ```
    1. Login with email+password, get session A
    2. Login with Google as different account → 409 (account link required)
    3. Verify no session hijacking
    ```

---

## Running Security Tests

```bash
# Install test dependencies
npm install --save-dev jest supertest

# Run security test suite
npm test -- securityTests.test.js

# Run specific scenario
npm test -- securityTests.test.js -t "SQL Injection in Login"

# Generate coverage report
npm test -- --coverage securityTests.test.js
```

## Expected Results

- ✓ All 49 scenarios should pass
- ✓ No unhandled exceptions
- ✓ Proper error codes (400, 401, 403, 429)
- ✓ No sensitive data leaked
- ✓ Performance: <200ms per request

## References

- OWASP Top 10: https://owasp.org/Top10/
- Security test implementation: `central-accounts/securityTests.test.js`
