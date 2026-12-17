<script lang="ts">
	import { ripple } from '#lib/ripple';
	import type { Role } from '#lib/types';
	import { HandHelping, House, Shield } from '@lucide/svelte';
	import type { PageProps } from './$types';

	let { form }: PageProps = $props();
	let selectedRole = $state<Role | null>(null);
	const role = $derived(selectedRole ?? form?.role ?? 'warga');
</script>

<svelte:head><title>Daftar · Friendly Neighborhood</title></svelte:head>

<main class="pad sheet stack" style="padding-top: 28px;">
	<div>
		<p class="kicker">Akun baru</p>
		<h1>Buat akun</h1>
		<p class="lead">Isi data diri. Pilih peran sesuai tugas Anda di kelurahan.</p>
	</div>
	{#if form?.message}<p class="error">{form.message}</p>{/if}
	<form class="stack" method="POST">
		<label class="field">
			<span>Nama lengkap</span>
			<input name="fullName" required value={form?.fullName ?? ''} placeholder="Nama lengkap" />
		</label>
		<label class="field">
			<span>Nomor HP</span>
			<input name="phone" inputmode="tel" required value={form?.phone ?? ''} placeholder="081234567890" />
			<small class="muted">Nomor ini dipakai untuk masuk dan menghubungi saat siaga.</small>
		</label>
		<label class="field">
			<span>Kata sandi</span>
			<input name="password" type="password" minlength="8" required placeholder="Minimal 8 karakter" />
		</label>
		<fieldset class="stack-s" style="border:0; padding:0; margin:0;">
			<legend class="label">Peran</legend>
			<label class="choice" class:selected={role === 'warga'}>
				<span class="mark"><House size={18} /></span>
				<span class="copy">
					<strong>Warga</strong>
					<p>Menerima kabar siaga dan mengonfirmasi kondisi.</p>
				</span>
				<input type="radio" name="role" value="warga" checked={role === 'warga'} onchange={() => (selectedRole = 'warga')} />
				<span class="radio"></span>
			</label>
			<label class="choice" class:selected={role === 'rt'}>
				<span class="mark"><Shield size={18} /></span>
				<span class="copy">
					<strong>Ketua RT</strong>
					<p>Melihat dasbor warga dan mengecek yang belum merespons.</p>
				</span>
				<input type="radio" name="role" value="rt" checked={role === 'rt'} onchange={() => (selectedRole = 'rt')} />
				<span class="radio"></span>
			</label>
			<label class="choice" class:selected={role === 'relawan'}>
				<span class="mark"><HandHelping size={18} /></span>
				<span class="copy">
					<strong>Relawan</strong>
					<p>Membantu ketua RT mengecek warga yang membutuhkan.</p>
				</span>
				<input type="radio" name="role" value="relawan" checked={role === 'relawan'} onchange={() => (selectedRole = 'relawan')} />
				<span class="radio"></span>
			</label>
		</fieldset>
		{#if role !== 'warga'}
			<label class="field">
				<span>Kode undangan staf</span>
				<input name="inviteCode" type="password" autocomplete="off" required placeholder="Masukkan kode undangan RT/relawan" />
				<small class="muted">Diperlukan untuk mendaftar sebagai Ketua RT atau Relawan.</small>
			</label>
		{/if}
		<button class="btn primary" use:ripple type="submit">Lanjut</button>
	</form>
	<p class="muted">Sudah punya akun? <a href="/masuk">Masuk</a></p>
</main>

<style>
	label.choice input { position: absolute; opacity: 0; }
	label.choice { position: relative; }
</style>
