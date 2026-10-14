export function reportNavigationFailure(navigation: Promise<boolean>, onFailure: () => void): void {
  navigation.then(
    (completed) => {
      if (!completed) onFailure();
    },
    () => onFailure(),
  );
}
