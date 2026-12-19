const fs = require('fs');
const path = require('path');

const {
  isTrustedOtaBundleUrl,
  validateOtaUpdatePayload,
} = require('../src/services/otaResolver');
const { isValidQuizApiUrl } = require('../src/services/quizService');

describe('Phase 2 Security Invariants', () => {
  test('otaResolver rejects untrusted URLs, HTTP URLs, and missing integrity hashes', () => {
    expect(isTrustedOtaBundleUrl('http://uwpnfnwqluxhzlnewcgp.supabase.co/bundle.zip')).toBe(false);
    expect(isTrustedOtaBundleUrl('https://evil.example.com/bundle.zip')).toBe(false);
    expect(
      isTrustedOtaBundleUrl('https://uwpnfnwqluxhzlnewcgp.supabase.co/storage/v1/object/sign/bundles/b.zip')
    ).toBe(true);

    expect(
      validateOtaUpdatePayload({
        id: '11111111-1111-1111-1111-111111111111',
        status: 'UPDATE',
        fileUrl: 'https://evil.example.com/malicious.zip',
        fileHash: 'sha256:abc',
      })
    ).toBeNull();

    expect(
      validateOtaUpdatePayload({
        id: '11111111-1111-1111-1111-111111111111',
        status: 'UPDATE',
        fileUrl: 'https://uwpnfnwqluxhzlnewcgp.supabase.co/storage/v1/object/sign/bundles/b.zip',
        fileHash: '',
      })
    ).toBeNull();

    const valid = {
      id: '11111111-1111-1111-1111-111111111111',
      status: 'UPDATE',
      fileUrl: 'https://uwpnfnwqluxhzlnewcgp.supabase.co/storage/v1/object/sign/bundles/b.zip',
      fileHash: 'sig:v1:abc123',
    };
    expect(validateOtaUpdatePayload(valid)).toEqual(valid);
  });

  test('database.rules.json contains zero unauthenticated read or write true permissions', () => {
    const raw = fs.readFileSync(path.resolve(__dirname, '../database.rules.json'), 'utf8');
    expect(raw).not.toMatch(/"\.(read|write)"\s*:\s*true/);
  });

  test('quizService validates HTTPS URLs and blocks HTTP/loopback/private hosts', () => {
    expect(isValidQuizApiUrl('http://opentdb.com/api.php?amount=10')).toBe(false);
    expect(isValidQuizApiUrl('https://localhost/quiz')).toBe(false);
    expect(isValidQuizApiUrl('https://127.0.0.1/quiz')).toBe(false);
    expect(isValidQuizApiUrl('https://192.168.1.5/quiz')).toBe(false);
    expect(isValidQuizApiUrl('https://opentdb.com/api.php?amount=10')).toBe(true);
  });
});
