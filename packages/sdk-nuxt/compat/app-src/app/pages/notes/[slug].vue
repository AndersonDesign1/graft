<script setup lang="ts">
const route = useRoute();
const slug = () => String(route.params.slug);
const { data: note, error } = await useGraftContent("notes", slug);
if (error.value) throw error.value;
if (!note.value) throw createError({ statusCode: 404, statusMessage: "No such note" });
</script>

<template>
  <main v-if="note">
    <h1>{{ note.data.title }}</h1>
    <p class="summary">{{ note.data.summary }}</p>
    <NuxtLink id="to-home-from-note" to="/home">Home</NuxtLink>
  </main>
</template>
