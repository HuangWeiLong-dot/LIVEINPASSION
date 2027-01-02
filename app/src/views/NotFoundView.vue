<script setup>
import EditorialState from '../components/EditorialState.vue';
</script>

<template>
  <EditorialState route-name="not-found" label="404">
    Beyond the frame.
    <template #action><RouterLink to="/threshold">RETURN TO THRESHOLD</RouterLink></template>
  </EditorialState>
</template>
