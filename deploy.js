import { exec } from 'child_process';

// Hàm thực thi lệnh shell
const runCommand = (command) => {
    return new Promise((resolve, reject) => {
        exec(command, (error, stdout, stderr) => {
            if (error) {
                console.error(`❌ Lỗi: ${error.message}`);
                reject(error);
                return;
            }
            if (stderr) {
                console.warn(`⚠️ Cảnh báo: ${stderr}`);
            }
            console.log(stdout);
            resolve(stdout);
        });
    });
};

const updateGithub = async () => {
    try {
        // Lấy tham số commit message từ dòng lệnh (nếu có)
        const commitMessage = process.argv[2] || 'Cập nhật dự án tự động';

        console.log('🚀 Bắt đầu đẩy code lên GitHub...');

        // 1. Git Add
        console.log('📦 Đang thêm files (git add)...');
        await runCommand('git add .');

        // 2. Git Commit
        console.log(`📝 Đang commit với nội dung: "${commitMessage}"...`);
        await runCommand(`git commit -m "${commitMessage}"`);

        // 3. Git Push
        console.log('⬆️ Đang đẩy lên GitHub (git push)...');
        await runCommand('git push');

        console.log('✅ XONG! Dự án đã được cập nhật lên GitHub thành công.');
    } catch (err) {
        console.error('❌ Quá trình thất bại. Vui lòng kiểm tra lại git status.');
    }
};

updateGithub();