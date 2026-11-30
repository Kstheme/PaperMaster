export async function displayPreference(page, name, value) {
  const trigger = page.locator('.preference-disclosure');
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
  const group = page.locator('[data-preference="' + name + '"]');
  if (value !== undefined) {
    const option = group.locator('[data-choice="' + value + '"]');
    await option.click();
    await group.locator('[data-state="on"][data-choice="' + value + '"]').waitFor();
  }
  const selected = await group.locator('[data-state="on"]').getAttribute('data-choice');
  await page.keyboard.press('Escape');
  await group.waitFor({ state: 'hidden' });
  return selected;
}
