import React from 'react';
import { Button } from '@animate-ui/react/primitives/buttons/button';

export function DisclosureTrigger(props) {
  return <Button asChild><summary {...props}/></Button>;
}
